import { afterEach, expect, test } from "bun:test"
import { RGBA } from "@opentui/core"
import { testRender } from "@opentui/react/test-utils"
import { useKeyboard } from "@opentui/react"
import { act, useState, type ReactNode } from "react"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { formatSize, Pane, safeName } from "../src/ui/pane.tsx"
import { PreviewPane } from "../src/ui/preview-pane.tsx"
import { DEFAULTS } from "../src/config.ts"
import { makeTheme } from "../src/theme.ts"
import type { Arrange } from "../src/state.ts"
import type { Entry, Settings, Span } from "../src/types.ts"

const settings: Settings = { ...DEFAULTS, columnRatios: [...DEFAULTS.columnRatios] }
const passArrange: Arrange = (entries) => entries

const temps: string[] = []
let setup: Awaited<ReturnType<typeof testRender>> | undefined

afterEach(async () => {
  setup?.renderer.destroy()
  setup = undefined
  await Promise.all(temps.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

function entry(name: string, patch: Partial<Entry> = {}): Entry {
  return {
    name,
    path: `/pane/${name}`,
    isDir: false,
    isLink: false,
    broken: false,
    size: 0,
    mode: 0o100644,
    mtimeMs: 0,
    ctimeMs: 0,
    atimeMs: 0,
    ...patch,
  }
}

function files(count: number): Entry[] {
  return Array.from({ length: count }, (_, at) => {
    const name = `file${String(at).padStart(2, "0")}.txt`
    return entry(name, { path: `/pane/${name}`, size: at })
  })
}

async function render(node: ReactNode, width: number, height: number) {
  await act(async () => {
    setup = await testRender(node, { width, height, useMouse: true })
  })
  const app = setup!
  const frame = async () => {
    await act(async () => app.renderOnce())
    return app.captureCharFrame()
  }
  const spans = async () => {
    await act(async () => app.renderOnce())
    return app.captureSpans()
  }
  const click = async (x: number, y: number, button?: 0 | 2) => {
    await act(async () => app.mockMouse.click(x, y, button))
    await act(async () => app.renderOnce())
    return app.captureCharFrame()
  }
  const scroll = async (x: number, y: number, direction: "up" | "down") => {
    await act(async () => app.mockMouse.scroll(x, y, direction))
    await act(async () => app.renderOnce())
    return app.captureCharFrame()
  }
  const press = async (key: string) => {
    await act(async () => app.mockInput.pressKey(key))
    await act(async () => app.renderOnce())
    return app.captureCharFrame()
  }
  const settle = async (ms = 80) => {
    await act(async () => {
      await Bun.sleep(ms)
    })
    await act(async () => app.renderOnce())
    return app.captureCharFrame()
  }
  await frame()
  return { app, frame, spans, click, scroll, press, settle }
}

function at(text: string, needle: string): string {
  return text.split("\n").find((line) => line.includes(needle)) ?? ""
}

function frameLines(text: string): string[] {
  const trimmed = text.endsWith("\n") ? text.slice(0, -1) : text
  return trimmed.split("\n")
}

test("formatSize counts in 1024s and safeName replaces control characters", () => {
  expect(formatSize(0)).toBe("0 B")
  expect(formatSize(999)).toBe("999 B")
  expect(formatSize(1024)).toBe("1.0 K")
  expect(formatSize(56 * 1024)).toBe("56 K")
  expect(formatSize(1536)).toBe("1.5 K")
  expect(formatSize(8.9 * 1024 * 1024)).toBe("8.9 M")
  expect(formatSize(3 * 1024 ** 3)).toBe("3.0 G")
  expect(safeName("a\u0001b\u007fc\u009fd")).toBe("a\ufffdb\ufffdc\ufffdd")
  expect(safeName("caf\u00e9.txt")).toBe("caf\u00e9.txt")
})

test("Pane shows only rows that fit and keeps three rows below the cursor", async () => {
  const entries = files(20)
  const h = await render(
    <Pane entries={entries} cursor="/pane/file10.txt" rows={10} columns={24} showSize />,
    24,
    10,
  )
  const text = await h.frame()
  const lines = frameLines(text)
  expect(lines).toHaveLength(10)
  expect(at(text, "file04.txt")).not.toBe("")
  expect(at(text, "file00.txt")).toBe("")
  expect(at(text, "file19.txt")).toBe("")
  expect(lines.findIndex((line) => line.includes("file10.txt"))).toBe(6)
  const frame = await h.spans()
  expect(frame.lines[6]!.spans.some((span) => (span.attributes & 32) !== 0)).toBe(true)
})

test("Pane rows are exactly columns wide and cut long names with an ellipsis", async () => {
  const entries = [
    entry("short.txt", { path: "/pane/short.txt", size: 1536 }),
    entry("folder", { path: "/pane/folder", isDir: true }),
    entry("averylongnamesomewhere.txt", { path: "/pane/averylongnamesomewhere.txt", size: 56 * 1024 }),
  ]
  const h = await render(<Pane entries={entries} rows={3} columns={20} showSize />, 20, 3)
  const text = await h.frame()
  for (const line of frameLines(text)) expect(Bun.stringWidth(line)).toBe(20)
  expect(text).toContain("1.5K")
  expect(text).toContain("…")
  expect(text).not.toContain("averylongnamesomewhere.txt")
  expect(at(text, "folder")).not.toContain("56K")
})

test("Pane draws icons, link suffixes and safe control characters", async () => {
  const entries = [
    entry("folder", { path: "/pane/folder", isDir: true }),
    entry("image.png", { path: "/pane/image.png" }),
    entry("doc.pdf", { path: "/pane/doc.pdf" }),
    entry("archive.zip", { path: "/pane/archive.zip" }),
    entry("code.ts", { path: "/pane/code.ts" }),
    entry("alpha.txt", { path: "/pane/alpha.txt" }),
    entry("blob.bin", { path: "/pane/blob.bin" }),
    entry("shortcut", { path: "/pane/shortcut", isLink: true }),
    entry("bad\u0001name", { path: "/pane/bad\u0001name" }),
  ]
  const h = await render(<Pane entries={entries} rows={9} columns={40} />, 40, 9)
  const text = await h.frame()
  expect(text).toContain("\uf07b folder")
  expect(text).toContain("\uf1c5 image.png")
  expect(text).toContain("\uf1c1 doc.pdf")
  expect(text).toContain("\uf1c6 archive.zip")
  expect(text).toContain("\uf1c9 code.ts")
  expect(text).toContain("\uf15c alpha.txt")
  expect(text).toContain("\uf15b blob.bin")
  expect(at(text, "shortcut")).toContain("shortcut@")
  expect(text).toContain("bad\ufffdname")
})

test("Pane inverts the cursor row, dims cut rows and bolds directories", async () => {
  const entries = [
    entry("dir", { path: "/pane/dir", isDir: true }),
    entry("marked.txt", { path: "/pane/marked.txt" }),
    entry("cut.txt", { path: "/pane/cut.txt" }),
  ]
  const h = await render(
    <Pane
      entries={entries}
      cursor="/pane/dir"
      marked={new Set(["/pane/marked.txt"])}
      cut={new Set(["/pane/cut.txt"])}
      rows={3}
      columns={30}
    />,
    30,
    3,
  )
  const frame = await h.spans()
  const dirRow = frame.lines.find((line) => line.spans.some((span) => span.text.includes("dir")))
  const markedRow = frame.lines.find((line) => line.spans.some((span) => span.text.includes("marked.txt")))
  const cutRow = frame.lines.find((line) => line.spans.some((span) => span.text.includes("cut.txt")))
  expect(dirRow?.spans.every((span) => (span.attributes & 32) !== 0)).toBe(true)
  expect(dirRow?.spans.every((span) => (span.attributes & 1) !== 0)).toBe(true)
  const palette = makeTheme()
  expect(dirRow?.spans[0]!.fg).toEqual(palette.accent)
  expect(markedRow?.spans[0]!.fg).toEqual(palette.fg)
  expect(markedRow?.spans[0]!.text.startsWith("*")).toBe(true)
  expect(markedRow?.spans.some((span) => (span.attributes & 2) !== 0)).toBe(false)
  expect(cutRow?.spans.some((span) => (span.attributes & 2) !== 0)).toBe(true)
})

test("Pane shows the empty text and selects a clicked row", async () => {
  const empty = await render(<Pane entries={[]} rows={2} columns={20} empty="Nothing here" />, 20, 2)
  expect(await empty.frame()).toContain("Nothing here")

  const entries = files(4)
  const selected: string[] = []
  const h = await render(
    <Pane entries={entries} rows={4} columns={24} onSelect={(item) => selected.push(item.path)} />,
    24,
    4,
  )
  await h.click(5, 2)
  expect(selected).toEqual(["/pane/file02.txt"])
})

test("Pane selects only on the left mouse button", async () => {
  const selected: string[] = []
  const h = await render(
    <Pane entries={files(3)} rows={3} columns={24} onSelect={(item) => selected.push(item.path)} />,
    24,
    3,
  )
  await h.click(5, 1, 2)
  expect(selected).toEqual([])
  await h.click(5, 1, 0)
  expect(selected).toEqual(["/pane/file01.txt"])
})

test("Pane sends the wheel to onScroll three rows at a time", async () => {
  const sent: number[] = []
  const h = await render(
    <Pane entries={files(10)} rows={10} columns={24} onScroll={(rows) => sent.push(rows)} />,
    24,
    10,
  )
  await h.scroll(5, 5, "down")
  await h.scroll(5, 5, "up")
  expect(sent).toEqual([3, -3])
})

test("PreviewPane shows Loading... while a preview is pending", async () => {
  const h = await render(
    <PreviewPane path="/pane/a.txt" loading preview={{ kind: "none" }} settings={settings} arrange={passArrange} rows={3} columns={30} />,
    30,
    3,
  )
  expect(await h.frame()).toContain("Loading...")
})

test("PreviewPane draws nothing for an empty preview", async () => {
  const h = await render(
    <PreviewPane path="/pane/a.txt" loading={false} preview={{ kind: "none" }} settings={settings} arrange={passArrange} rows={3} columns={30} />,
    30,
    3,
  )
  expect((await h.frame()).trim()).toBe("")
})

test("PreviewPane draws info text plainly", async () => {
  const h = await render(
    <PreviewPane
      path="/pane/a.txt"
      loading={false}
      preview={{ kind: "info", text: "Cannot read this file" }}
      settings={settings}
      arrange={passArrange}
      rows={3}
      columns={40}
    />,
    40,
    3,
  )
  expect(await h.frame()).toContain("Cannot read this file")
})

test("PreviewPane lists a directory through arrange with an empty filter", async () => {
  const seen: { entries: Entry[]; settings: Settings; filter: string }[] = []
  const arrange: Arrange = (entries, active, filter) => {
    seen.push({ entries, settings: active, filter })
    return entries
  }
  const entries = [
    entry("inner.txt", { path: "/pane/inner.txt", size: 12 }),
    entry("deeper", { path: "/pane/deeper", isDir: true }),
  ]
  const h = await render(
    <PreviewPane
      path="/pane"
      loading={false}
      preview={{ kind: "dir", entries }}
      settings={settings}
      arrange={arrange}
      rows={4}
      columns={30}
    />,
    30,
    4,
  )
  const text = await h.frame()
  expect(text).toContain("\uf15c inner.txt")
  expect(text).toContain("\uf07b deeper")
  expect(seen).toHaveLength(1)
  expect(seen[0]!.entries).toEqual(entries)
  expect(seen[0]!.settings).toBe(settings)
  expect(seen[0]!.filter).toBe("")
})

test("PreviewPane shows only visible text lines and its wheel scrolls them", async () => {
  const lines: Span[][] = Array.from({ length: 10 }, (_, at) => [{ text: `line ${at}` }])
  const h = await render(
    <PreviewPane path="/pane/a.txt" loading={false} preview={{ kind: "text", lines }} settings={settings} arrange={passArrange} rows={3} columns={30} />,
    30,
    3,
  )
  const first = await h.frame()
  expect(first).toContain("line 0")
  expect(first).toContain("line 2")
  expect(first).not.toContain("line 3")

  const scrolled = await h.scroll(5, 1, "down")
  expect(scrolled).toContain("line 3")
  expect(scrolled).not.toContain("line 0")

  await h.scroll(5, 1, "down")
  const clamped = await h.scroll(5, 1, "down")
  expect(clamped).toContain("line 7")
  expect(clamped).toContain("line 9")

  await h.scroll(5, 1, "up")
  await h.scroll(5, 1, "up")
  const back = await h.scroll(5, 1, "up")
  expect(back).toContain("line 0")
  expect(back).not.toContain("line 3")
})

test("PreviewPane clips text to columns and keeps span styles", async () => {
  const lines: Span[][] = [
    [{ text: "A".repeat(50) }],
    [{ text: "coloured", fg: 1, bg: [1, 2, 3], bold: true }],
  ]
  const h = await render(
    <PreviewPane path="/pane/a.txt" loading={false} preview={{ kind: "text", lines }} settings={settings} arrange={passArrange} rows={2} columns={10} />,
    10,
    2,
  )
  const frame = await h.spans()
  const first = frame.lines[0]!.spans.map((span) => span.text).join("")
  expect(first).toBe("AAAAAAAAAA")
  const styled = frame.lines[1]!.spans[0]!
  expect((styled.attributes & 1) !== 0).toBe(true)
  expect(styled.fg).toEqual(RGBA.fromIndex(1))
  expect(styled.bg).toEqual(RGBA.fromInts(1, 2, 3))
})

test("PreviewPane returns text to the top when the path changes", async () => {
  const lines: Span[][] = Array.from({ length: 10 }, (_, at) => [{ text: `line ${at}` }])
  function Switcher(props: { first: string; second: string; lines: Span[][] }) {
    const [at, setAt] = useState(props.first)
    useKeyboard((key) => {
      if (key.name === "x") setAt(props.second)
    })
    return (
      <PreviewPane path={at} loading={false} preview={{ kind: "text", lines: props.lines }} settings={settings} arrange={passArrange} rows={3} columns={30} />
    )
  }
  const h = await render(<Switcher first="/pane/a.txt" second="/pane/b.txt" lines={lines} />, 30, 3)
  await h.scroll(5, 1, "down")
  await h.scroll(5, 1, "down")
  expect(await h.frame()).toContain("line 6")
  const changed = await h.press("x")
  expect(changed).toContain("line 0")
  expect(changed).not.toContain("line 6")
})

test("PreviewPane renders markdown in a scrollbox", async () => {
  const h = await render(
    <PreviewPane
      path="/pane/readme.md"
      loading={false}
      preview={{ kind: "markdown", text: "# Project\n\nA body with **bold** text." }}
      settings={settings}
      arrange={passArrange}
      rows={6}
      columns={40}
    />,
    40,
    6,
  )
  const text = await h.settle()
  expect(text).toContain("Project")
  expect(text).toContain("A body")
})

test("PreviewPane reports an image it cannot show", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ranger-pane-"))
  temps.push(dir)
  const missing = join(dir, "missing.png")
  await writeFile(join(dir, "note.txt"), "note")
  const h = await render(
    <PreviewPane path={missing} loading={false} preview={{ kind: "image", source: missing }} settings={settings} arrange={passArrange} rows={4} columns={30} />,
    30,
    4,
  )
  let text = await h.settle(60)
  for (let attempt = 0; attempt < 10 && !text.includes("Cannot show this image"); attempt++) {
    text = await h.settle(40)
  }
  expect(text).toContain("Cannot show this image")
})

test("Pane and PreviewPane take every colour from the theme", async () => {
  for (const source of ["src/ui/pane.tsx", "src/ui/preview-pane.tsx"]) {
    const text = await Bun.file(source).text()
    expect(text).not.toMatch(/#[0-9a-fA-F]{3,8}/)
    expect(text).toContain("makeTheme")
  }
})



