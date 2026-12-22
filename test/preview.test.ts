import { afterEach, describe, expect, test } from "bun:test"
import { lstat, mkdtemp, readFile, rm, symlink, truncate, writeFile } from "node:fs/promises"
import { createServer, type Server } from "node:net"
import { basename, join } from "node:path"
import { tmpdir } from "node:os"
import { parseAnsi } from "../src/ansi.ts"
import { loadPreview } from "../src/preview.ts"
import type { Entry, Settings } from "../src/types.ts"

const temps: string[] = []

async function temp(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "ranger-preview-"))
  temps.push(dir)
  return dir
}

afterEach(async () => {
  for (const dir of temps.splice(0)) await rm(dir, { recursive: true, force: true })
})

function settings(over: Partial<Settings> = {}): Settings {
  return {
    columnRatios: [1, 2, 3],
    showHidden: false,
    hiddenFilter: /^\./,
    sort: "basename",
    sortReverse: false,
    dirsFirst: true,
    ignoreCase: false,
    previewFiles: true,
    previewDirs: true,
    previewImages: true,
    mouse: true,
    ...over,
  }
}

async function entryAt(path: string, over: Partial<Entry> = {}): Promise<Entry> {
  const stats = await lstat(path)
  return {
    name: basename(path),
    path,
    isDir: stats.isDirectory(),
    isLink: stats.isSymbolicLink(),
    broken: false,
    size: stats.size,
    mode: stats.mode,
    mtimeMs: stats.mtimeMs,
    ctimeMs: stats.ctimeMs,
    atimeMs: stats.atimeMs,
    ...over,
  }
}

function signal(): AbortSignal {
  return new AbortController().signal
}

function texts(lines: { text: string }[][]): string[] {
  return lines.map((spans) => spans.map((span) => span.text).join(""))
}

async function run(cmd: string[], cwd?: string): Promise<number> {
  const proc = Bun.spawn({ cmd, cwd, stdout: "ignore", stderr: "ignore" })
  return proc.exited
}

const PNG_1X1 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="

const MINIMAL_PDF = `%PDF-1.1
1 0 obj
<< /Type /Catalog /Pages 2 0 R >>
endobj
2 0 obj
<< /Type /Pages /Kids [3 0 R] /Count 1 >>
endobj
3 0 obj
<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Resources << >> >>
endobj
trailer
<< /Root 1 0 R >>
%%EOF
`

describe("rule 1: links and directories", () => {
  test("a broken link previews as info", async () => {
    const dir = await temp()
    const path = join(dir, "broken")
    await symlink(join(dir, "missing"), path)
    const preview = await loadPreview(await entryAt(path, { broken: true }), settings(), signal())
    expect(preview).toEqual({ kind: "info", text: "Broken link" })
  })

  test("a directory previews its entries, or none when previewDirs is false", async () => {
    const dir = await temp()
    await writeFile(join(dir, "one.txt"), "one")
    const path = join(dir, "sub")
    await Bun.spawn({ cmd: ["mkdir", path] }).exited
    expect((await loadPreview(await entryAt(dir), settings(), signal())).kind).toBe("dir")
    const sub = await entryAt(path)
    const listed = await loadPreview(sub, settings(), signal())
    expect(listed.kind).toBe("dir")
    if (listed.kind !== "dir") throw new Error("expected dir")
    expect(listed.entries.map((entry) => entry.name)).toEqual([])
    expect(await loadPreview(sub, settings({ previewDirs: false }), signal())).toEqual({ kind: "none" })
  })

  test("a link to a directory previews as dir", async () => {
    const dir = await temp()
    const target = join(dir, "target")
    await Bun.spawn({ cmd: ["mkdir", target] }).exited
    const link = join(dir, "link")
    await symlink(target, link)
    const preview = await loadPreview(await entryAt(link, { isDir: true, isLink: true }), settings(), signal())
    expect(preview.kind).toBe("dir")
  })
})

describe("rule 2: settings and special files", () => {
  test("previewFiles false previews nothing", async () => {
    const dir = await temp()
    const path = join(dir, "a.txt")
    await writeFile(path, "hello")
    expect(await loadPreview(await entryAt(path), settings({ previewFiles: false }), signal())).toEqual({ kind: "none" })
  })

  test("a FIFO previews as info and is never opened", async () => {
    const dir = await temp()
    const path = join(dir, "pipe")
    expect(await run(["mkfifo", path])).toBe(0)
    const preview = await loadPreview(await entryAt(path), settings(), signal())
    expect(preview.kind).toBe("info")
    if (preview.kind !== "info") throw new Error("expected info")
    expect(preview.text).not.toBe("Empty file")
  })

  test("previewFiles false wins over the FIFO check", async () => {
    const dir = await temp()
    const path = join(dir, "pipe")
    expect(await run(["mkfifo", path])).toBe(0)
    expect(await loadPreview(await entryAt(path), settings({ previewFiles: false }), signal())).toEqual({ kind: "none" })
  })

  test("a socket previews as info", async () => {
    const dir = await temp()
    const path = join(dir, "sock")
    const server: Server = createServer()
    try {
      await new Promise<void>((resolve, reject) => {
        server.once("error", reject)
        server.listen(path, () => resolve())
      })
      const preview = await loadPreview(await entryAt(path), settings(), signal())
      expect(preview.kind).toBe("info")
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  })

  test("a device previews as info", async () => {
    const preview = await loadPreview(await entryAt("/dev/null"), settings(), signal())
    expect(preview.kind).toBe("info")
  })

  test("an empty file previews as Empty file", async () => {
    const dir = await temp()
    const path = join(dir, "empty")
    await writeFile(path, "")
    expect(await loadPreview(await entryAt(path), settings(), signal())).toEqual({ kind: "info", text: "Empty file" })
  })
})

describe("rule 3: images", () => {
  test("a small PNG previews as an image path", async () => {
    const dir = await temp()
    const path = join(dir, "tiny.png")
    await writeFile(path, Buffer.from(PNG_1X1, "base64"))
    const preview = await loadPreview(await entryAt(path), settings(), signal())
    expect(preview).toEqual({ kind: "image", source: path })
  })

  test("previewImages false skips the image preview", async () => {
    const dir = await temp()
    const path = join(dir, "tiny.png")
    await writeFile(path, Buffer.from(PNG_1X1, "base64"))
    const preview = await loadPreview(await entryAt(path), settings({ previewImages: false }), signal())
    expect(preview.kind).not.toBe("image")
  })

  test("an image over 50 MB is not previewed as an image", async () => {
    const dir = await temp()
    const path = join(dir, "huge.png")
    await writeFile(path, "")
    await truncate(path, 50 * 1024 * 1024 + 1)
    const preview = await loadPreview(await entryAt(path), settings(), signal())
    expect(preview.kind).not.toBe("image")
  })

  test("every listed image extension previews as an image", async () => {
    const dir = await temp()
    for (const name of ["a.png", "b.jpg", "c.jpeg", "d.webp", "e.gif"]) {
      const path = join(dir, name)
      await writeFile(path, Buffer.from(PNG_1X1, "base64"))
      expect(await loadPreview(await entryAt(path), settings(), signal())).toEqual({ kind: "image", source: path })
    }
  })
})

describe("rule 4: PDF page one", () => {
  test("a minimal PDF becomes a PNG in memory", async () => {
    const dir = await temp()
    const path = join(dir, "page.pdf")
    await writeFile(path, MINIMAL_PDF)
    const preview = await loadPreview(await entryAt(path), settings(), signal())
    expect(preview.kind).toBe("image")
    if (preview.kind !== "image") throw new Error("expected image")
    expect(preview.source).toBeInstanceOf(Uint8Array)
    const bytes = preview.source as Uint8Array
    expect([...bytes.subarray(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47])
  })
})

describe("rule 5: archives", () => {
  test("a tar.gz lists its members as text", async () => {
    const dir = await temp()
    await writeFile(join(dir, "inside.txt"), "inside")
    const path = join(dir, "bundle.tar.gz")
    expect(await run(["tar", "--create", "--gzip", "--file", path, "inside.txt"], dir)).toBe(0)
    const preview = await loadPreview(await entryAt(path), settings(), signal())
    expect(preview.kind).toBe("text")
    if (preview.kind !== "text") throw new Error("expected text")
    const lines = texts(preview.lines)
    expect(lines.length).toBeLessThanOrEqual(500)
    expect(lines.join("\n")).toContain("inside.txt")
  })
})

describe("rule 6: markdown", () => {
  test("a small .md file previews as markdown", async () => {
    const dir = await temp()
    const path = join(dir, "notes.md")
    const body = "# Title\n\nHello\n"
    await writeFile(path, body)
    expect(await loadPreview(await entryAt(path), settings(), signal())).toEqual({ kind: "markdown", text: body })
  })

  test("markdown is case insensitive", async () => {
    const dir = await temp()
    const path = join(dir, "notes.MD")
    await writeFile(path, "# Title")
    expect(await loadPreview(await entryAt(path), settings(), signal())).toEqual({ kind: "markdown", text: "# Title" })
  })

  test("a .md file over 256 KB falls through to the text rules", async () => {
    const dir = await temp()
    const path = join(dir, "huge.md")
    await writeFile(path, "# Title\n".repeat(40 * 1024))
    const preview = await loadPreview(await entryAt(path), settings(), signal())
    expect(preview.kind).toBe("text")
  })
})

describe("rule 7: text", () => {
  test("bat colour output parses into styled spans", async () => {
    const dir = await temp()
    const path = join(dir, "colour.txt")
    await writeFile(path, "\u001b[1;31mred\u001b[0m plain\nsecond line\n")
    const preview = await loadPreview(await entryAt(path), settings(), signal())
    expect(preview.kind).toBe("text")
    if (preview.kind !== "text") throw new Error("expected text")
    const lines = preview.lines
    expect(texts(lines)).toEqual(["red plain", "second line"])
    const red = lines[0].find((span) => span.text === "red")
    expect(red?.fg).toBe(1)
    expect(red?.bold).toBe(true)
    const plain = lines[0].find((span) => span.text === " plain")
    expect(plain?.fg).toBeUndefined()
    expect(plain?.bold).toBeUndefined()
  })

  test("an OSC 52 sequence never reaches a span", async () => {
    const dir = await temp()
    const path = join(dir, "osc.txt")
    await writeFile(path, "before\u001b]52;c;SGVsbG8=\u0007after\n")
    const preview = await loadPreview(await entryAt(path), settings(), signal())
    expect(preview.kind).toBe("text")
    if (preview.kind !== "text") throw new Error("expected text")
    for (const span of preview.lines.flat()) expect(span.text).not.toContain("SGVsbG8")
    expect(texts(preview.lines)[0]).toBe("beforeafter")
  })

  test("a file over 2 MB shows the first 64 KB as plain text", async () => {
    const dir = await temp()
    const path = join(dir, "big.txt")
    const body = ("0123456789abcdef\n").repeat(160 * 1024)
    await writeFile(path, body)
    const preview = await loadPreview(await entryAt(path), settings(), signal())
    expect(preview.kind).toBe("text")
    if (preview.kind !== "text") throw new Error("expected text")
    const lines = texts(preview.lines)
    expect(lines[0]).toBe("0123456789abcdef")
    expect(lines.join("\n").length).toBeLessThanOrEqual(64 * 1024)
    expect(lines.length).toBeGreaterThan(1)
  })

  test("bat missing falls back to plain text", async () => {
    const dir = await temp()
    const path = join(dir, "plain.txt")
    await writeFile(path, "\u001b[32mgreen\u001b[0m\n")
    const modulePath = join(import.meta.dir, "..", "src", "preview.ts")
    const script = `
      import { lstat } from "node:fs/promises"
      import { loadPreview } from ${JSON.stringify(modulePath)}
      const path = ${JSON.stringify(path)}
      const stats = await lstat(path)
      const entry = { name: ${JSON.stringify(basename(path))}, path, isDir: false, isLink: false, broken: false,
        size: stats.size, mode: stats.mode, mtimeMs: stats.mtimeMs, ctimeMs: stats.ctimeMs, atimeMs: stats.atimeMs }
      const settings = { columnRatios: [1, 2, 3], showHidden: false, hiddenFilter: /^\\./, sort: "basename",
        sortReverse: false, dirsFirst: true, ignoreCase: false, previewFiles: true, previewDirs: true,
        previewImages: true, mouse: true }
      const preview = await loadPreview(entry, settings, new AbortController().signal)
      console.log(JSON.stringify(preview))
    `
    const proc = Bun.spawn({
      cmd: [process.execPath, "-e", script],
      env: { ...process.env, PATH: "/usr/bin:/bin" },
      stdout: "pipe",
      stderr: "pipe",
    })
    const [stdout, stderr, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ])
    expect(code).toBe(0)
    if (code !== 0) throw new Error(stderr)
    const preview = JSON.parse(stdout.trim()) as { kind: string; lines: { text: string; fg?: number }[][] }
    expect(preview.kind).toBe("text")
    expect(preview.lines[0][0].fg).toBe(2)
    expect(texts(preview.lines)[0]).toBe("green")
  })

  test("a file with NUL bytes is not shown as text", async () => {
    const dir = await temp()
    const path = join(dir, "blob.bin")
    await writeFile(path, Buffer.from([0x00, 0x01, 0x02, 0x03]))
    const preview = await loadPreview(await entryAt(path), settings(), signal())
    expect(preview.kind).toBe("info")
    if (preview.kind !== "info") throw new Error("expected info")
    expect(preview.text.length).toBeGreaterThan(0)
  })
})

describe("rule 8: file output", () => {
  test("an unknown binary previews as file output", async () => {
    const dir = await temp()
    const path = join(dir, "unknown.dat")
    await writeFile(path, Buffer.from([0x00, 0x00, 0x00]))
    const preview = await loadPreview(await entryAt(path), settings(), signal())
    expect(preview.kind).toBe("info")
    if (preview.kind !== "info") throw new Error("expected info")
    const expected = (await Bun.spawn({ cmd: ["file", "--brief", "--dereference", "--", path], stdout: "pipe" }).stdout)
    const text = (await new Response(expected).text()).trim()
    expect(preview.text).toBe(text)
  })

  test("a failing tool falls back to file output", async () => {
    const dir = await temp()
    const path = join(dir, "broken.pdf")
    await writeFile(path, "not a pdf\n")
    const preview = await loadPreview(await entryAt(path), settings(), signal())
    expect(preview.kind).toBe("info")
    if (preview.kind !== "info") throw new Error("expected info")
    expect(preview.text).toContain("ASCII text")
  })
})

describe("abort", () => {
  test("an aborted signal rejects with signal.reason", async () => {
    const dir = await temp()
    const path = join(dir, "a.txt")
    await writeFile(path, "hello")
    const controller = new AbortController()
    const reason = new Error("stop")
    controller.abort(reason)
    const entry = await entryAt(path)
    await expect(loadPreview(entry, settings(), controller.signal)).rejects.toBe(reason)
  })

  test("an abort while a tool runs rejects with signal.reason", async () => {
    const dir = await temp()
    const path = join(dir, "a.pipe")
    await writeFile(path, "hello")
    const controller = new AbortController()
    const reason = new Error("mid-flight")
    const pending = loadPreview(await entryAt(path), settings(), controller.signal)
    controller.abort(reason)
    await expect(pending).rejects.toBe(reason)
  })
})

describe("parseAnsi", () => {
  test("splits lines and expands tabs to four spaces", () => {
    expect(texts(parseAnsi("\tx\ty"))).toEqual(["    x    y"])
    expect(texts(parseAnsi("one\n\ntwo\n"))).toEqual(["one", "", "two"])
  })

  test("drops control characters and other escape sequences", () => {
    expect(texts(parseAnsi("a\u0001b\r\u001b[2Kc\u001bPd\u001b\\e\u007f"))).toEqual(["abce"])
    expect(texts(parseAnsi("x\u001b[?25l\u001b[1Ay"))).toEqual(["xy"])
  })

  test("supports every required SGR attribute", () => {
    const lines = parseAnsi("\u001b[1mA\u001b[2mB\u001b[3mC\u001b[4mD\u001b[22mE\u001b[23mF\u001b[24mG\u001b[0mH")
    const spans = lines[0]
    const byText = (text: string) => spans.find((span) => span.text === text)
    expect(byText("A")?.bold).toBe(true)
    expect(byText("B")?.dim).toBe(true)
    expect(byText("C")?.italic).toBe(true)
    expect(byText("D")?.underline).toBe(true)
    expect(byText("E")?.bold).toBeUndefined()
    expect(byText("E")?.dim).toBeUndefined()
    expect(byText("F")?.italic).toBeUndefined()
    expect(byText("G")?.underline).toBeUndefined()
    expect(byText("H")).toEqual({ text: "H" })
  })

  test("supports palette and bright colours with resets", () => {
    const lines = parseAnsi("\u001b[31;42mA\u001b[39mB\u001b[49mC\u001b[95;105mD")
    const byText = (text: string) => lines[0].find((span) => span.text === text)
    expect(byText("A")).toMatchObject({ fg: 1, bg: 2 })
    expect(byText("B")?.fg).toBeUndefined()
    expect(byText("B")?.bg).toBe(2)
    expect(byText("C")?.bg).toBeUndefined()
    expect(byText("D")?.fg).toBe(13)
  })

  test("supports 256 and true colour", () => {
    const lines = parseAnsi("\u001b[38;5;200;48;5;53mA\u001b[38;2;10;20;30mB")
    const byText = (text: string) => lines[0].find((span) => span.text === text)
    expect(byText("A")).toMatchObject({ fg: 200, bg: 53 })
    expect(byText("B")?.fg).toEqual([10, 20, 30])
  })

  test("never leaks an OSC 52 payload", () => {
    for (const terminator of ["\u0007", "\u001b\\"]) {
      const parsed = parseAnsi(`x\u001b]52;c;c2VjcmV0${terminator}y`)
      expect(texts(parsed)).toEqual(["xy"])
    }
  })
})
