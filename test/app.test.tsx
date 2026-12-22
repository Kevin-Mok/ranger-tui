import { afterEach, expect, test } from "bun:test"
import { testRender } from "@opentui/react/test-utils"
import { act } from "react"
import { symlink, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { basename, join } from "node:path"
import { App } from "../src/ui/app.tsx"
import { DEFAULTS, KeyMap } from "../src/config.ts"
import { arrange, listDir, ops as fileOps } from "../src/files.ts"
import type { Command, Deps, FileOps, LoadedConfig, Preview } from "../src/types.ts"

const parse = (line: string): Command => {
  switch (line) {
    case "move down": return { type: "move", dx: 0, dy: 1, pages: false }
    case "move up": return { type: "move", dx: 0, dy: -1, pages: false }
    case "move left": return { type: "move", dx: -1, dy: 0, pages: false }
    case "move right": return { type: "move", dx: 1, dy: 0, pages: false }
    case "move top": return { type: "move", dx: 0, dy: 0, to: 0, pages: false }
    case "move bottom": return { type: "move", dx: 0, dy: 0, to: -1, pages: false }
    case "page down": return { type: "move", dx: 0, dy: 1, pages: true }
    case "page up": return { type: "move", dx: 0, dy: -1, pages: true }
    case "cut": return { type: "buffer", op: "cut", mode: "set" }
    case "copy": return { type: "buffer", op: "copy", mode: "set" }
    case "uncut": return { type: "uncut" }
    case "delete": return { type: "delete" }
    case "paste": return { type: "paste", overwrite: false }
    case "paste overwrite": return { type: "paste", overwrite: true }
    case "mark": return { type: "mark", all: false, value: "toggle" }
    case "mark all": return { type: "mark", all: true, value: "toggle" }
    case "tab new": return { type: "tab-new" }
    case "tab close": return { type: "tab-close" }
    case "quit": return { type: "quit", all: false }
    case "quit all": return { type: "quit", all: true }
    case "help": return { type: "help" }
    case "reload": return { type: "reload" }
    case "reload config": return { type: "reload-config" }
    case "reset": return { type: "reset" }
    case "abort": return { type: "abort" }
    case "yank path": return { type: "yank", what: "path" }
    case "rename start": return { type: "rename-prompt", at: "start" }
    case "edit": return { type: "edit" }
    case "fzf": return { type: "fzf" }
    case "shell fail": return { type: "shell", line: "false", flags: "" }
    case "shell ok": return { type: "shell", line: "true", flags: "" }
    case "touch note.txt": return { type: "touch", name: "note.txt" }
    case "mkdir newdir": return { type: "mkdir", name: "newdir" }
    case "set mouse": return { type: "set", key: "mouse", value: "toggle" }
    case "set preview files off": return { type: "set", key: "previewFiles", value: "false" }
    case "unsupported watch": return { type: "unsupported", line: "watch" }
    case "console": return { type: "console", text: "" }
    case "console search ": return { type: "console", text: "search " }
    case "console rename ": return { type: "console", text: "rename " }
    case "console filter ": return { type: "console", text: "filter " }
    default: break
  }
  if (line.startsWith("console ")) return { type: "console", text: line.slice(8) }
  if (line.startsWith("search ")) return { type: "search", pattern: line.slice(7) }
  if (line.startsWith("filter ")) return { type: "filter", pattern: line.slice(7) }
  if (line.startsWith("rename ")) return { type: "rename", to: line.slice(7) }
  if (line.startsWith("cd ")) return { type: "cd", path: line.slice(3), resolve: false }
  return { type: "unsupported", line }
}

const BINDINGS: [string, string][] = [
  ["j", "move down"], ["k", "move up"], ["h", "move left"], ["l", "move right"],
  ["gg", "move top"], ["G", "move bottom"], ["<c-d>", "page down"], ["<c-u>", "page up"],
  ["dd", "cut"], ["dD", "delete"], ["yy", "copy"], ["pp", "paste"], ["P", "paste overwrite"],
  ["v", "mark"], ["V", "mark all"], ["u", "uncut"], ["r", "reload"], ["q", "quit"], ["Q", "quit all"],
  ["?", "help"], [":", "console"], ["/", "console search "], ["cw", "console rename "],
  ["zf", "console filter "], ["zm", "set mouse"], ["gt", "tab new"], ["W", "unsupported watch"],
  ["X", "set preview files off"], ["R", "reload config"], ["Z", "reset"], ["A", "abort"],
  ["Y", "yank path"], ["E", "edit"], ["F", "fzf"], ["S", "shell fail"], ["O", "shell ok"],
  ["I", "rename start"], ["N", "touch note.txt"], ["M", "mkdir newdir"],
  ...Array.from({ length: 12 }, (_, i) => [`<f${i + 1}>`, "move down"] as [string, string]),
]

function buildKeys(): KeyMap {
  const keys = new KeyMap()
  for (const [key, line] of BINDINGS) keys.bind(key, line)
  return keys
}

const config: LoadedConfig = {
  settings: { ...DEFAULTS, columnRatios: [...DEFAULTS.columnRatios] },
  keys: buildKeys(),
  unsupported: [],
}

interface Calls {
  open: string[]
  edit: string[]
  shell: [string, string, string][]
  yank: string[]
  copy: [string[], string, boolean][]
  move: [string[], string, boolean][]
  remove: string[][]
  rename: [string, string][]
  touch: [string, string][]
  mkdir: [string, string][]
  setMouse: boolean[]
  reloadConfig: number
  pick: number
  list: string[]
  preview: string[]
}

const emptyCalls = (): Calls => ({
  open: [], edit: [], shell: [], yank: [], copy: [], move: [], remove: [], rename: [],
  touch: [], mkdir: [], setMouse: [], reloadConfig: 0, pick: 0, list: [], preview: [],
})

interface Patches {
  lists?: (dir: string) => Promise<ReturnType<typeof listDir> extends Promise<infer T> ? T : never>
  preview?: Deps["preview"]
  shell?: Deps["shell"]
  pick?: Deps["pick"]
  ops?: Partial<FileOps>
  reloadConfig?: Deps["reloadConfig"]
}

function makeDeps(patches: Patches = {}): { deps: Deps; calls: Calls } {
  const calls = emptyCalls()
  const real: FileOps = { ...fileOps, ...patches.ops }
  const list: Deps["list"] = async (dir) => {
    calls.list.push(dir)
    return patches.lists ? patches.lists(dir) : listDir(dir)
  }
  const preview: Deps["preview"] = async (entry, settings, signal) => {
    calls.preview.push(entry.path)
    if (patches.preview) return patches.preview(entry, settings, signal)
    return { kind: "text", lines: [[{ text: `preview ${entry.name}` }]] }
  }
  const shell: Deps["shell"] = async (line, dir, flags) => {
    calls.shell.push([line, dir, flags])
    return patches.shell ? patches.shell(line, dir, flags) : line === "false" ? 3 : 0
  }
  const deps: Deps = {
    list,
    preview,
    ops: {
      copy: async (sources, dir, overwrite) => {
        calls.copy.push([sources, dir, overwrite])
        return real.copy(sources, dir, overwrite)
      },
      move: async (sources, dir, overwrite) => {
        calls.move.push([sources, dir, overwrite])
        return real.move(sources, dir, overwrite)
      },
      remove: async (paths) => {
        calls.remove.push(paths)
        return real.remove(paths)
      },
      rename: async (path, name) => {
        calls.rename.push([path, name])
        return real.rename(path, name)
      },
      touch: async (dir, name) => {
        calls.touch.push([dir, name])
        return real.touch(dir, name)
      },
      mkdir: async (dir, name) => {
        calls.mkdir.push([dir, name])
        return real.mkdir(dir, name)
      },
    },
    bookmarks: {
      get: async () => undefined,
      set: async () => {},
      unset: async () => {},
    },
    shell,
    open: async (path) => {
      calls.open.push(path)
      return 0
    },
    edit: async (path) => {
      calls.edit.push(path)
      return 0
    },
    pick: async (dir) => {
      calls.pick++
      return patches.pick ? patches.pick(dir) : undefined
    },
    yank: (text) => {
      calls.yank.push(text)
      return true
    },
    setMouse: (on) => {
      calls.setMouse.push(on)
    },
    reloadConfig: async () => {
      calls.reloadConfig++
      return patches.reloadConfig ? patches.reloadConfig() : config
    },
  }
  return { deps, calls }
}

const temps: string[] = []

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "ranger-ui-"))
  temps.push(dir)
  return dir
}

async function tree(): Promise<{ root: string; proj: string }> {
  const root = await tempDir()
  await mkdir(join(root, "folder"))
  await writeFile(join(root, "folder", "inner.txt"), "inner")
  await writeFile(join(root, "parent-only.txt"), "parent")
  const proj = join(root, "proj")
  await mkdir(proj)
  await writeFile(join(proj, "keep.txt"), "hello")
  await writeFile(join(proj, "alpha.txt"), "x".repeat(1536))
  await writeFile(join(proj, "image.png"), "png")
  await writeFile(join(proj, "doc.pdf"), "%PDF")
  await writeFile(join(proj, "archive.zip"), "PK")
  await writeFile(join(proj, "code.ts"), "code")
  await mkdir(join(proj, "folder"))
  await writeFile(join(proj, "folder", "inner.txt"), "inner")
  await symlink("keep.txt", join(proj, "shortcut"))
  return { root, proj }
}

async function many(dir: string, count: number): Promise<void> {
  for (let i = 0; i < count; i++) {
    const name = `file${String(i).padStart(2, "0")}.txt`
    await writeFile(join(dir, name), `${i}`)
  }
}

let setup: Awaited<ReturnType<typeof testRender>> | undefined

afterEach(async () => {
  setup?.renderer.destroy()
  setup = undefined
  await Promise.all(temps.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

type Harness = Awaited<ReturnType<typeof open>>

function key(app: Awaited<ReturnType<typeof testRender>>, name: string): void {
  if (name === "escape") app.mockInput.pressEscape()
  else if (name === "enter") app.mockInput.pressEnter()
  else if (name === "backspace") app.mockInput.pressBackspace()
  else if (name === "tab") app.mockInput.pressTab()
  else if (name === "up" || name === "down" || name === "left" || name === "right") app.mockInput.pressArrow(name)
  else app.mockInput.pressKey(name)
}

async function open(
  cwd: string,
  options: { deps?: Deps; config?: LoadedConfig; select?: string; width?: number; height?: number; wait?: boolean } = {},
) {
  let quits = 0
  const deps = options.deps ?? makeDeps().deps
  await act(async () => {
    setup = await testRender(
      <App
        deps={deps}
        config={options.config ?? config}
        cwd={cwd}
        select={options.select}
        arrange={arrange}
        parse={parse}
        expand={(text: string) => text}
        onQuit={() => { quits++ }}
      />,
      { width: options.width ?? 100, height: options.height ?? 20, useMouse: true },
    )
  })
  const app = setup!
  const frame = async () => {
    await act(async () => app.renderOnce())
    return app.captureCharFrame()
  }
  const press = async (...keys: string[]) => {
    for (const name of keys) {
      await act(async () => {
        key(app, name)
        if (name === "escape") await Bun.sleep(60)
      })
      await act(async () => app.renderOnce())
    }
    return app.captureCharFrame()
  }
  const type = async (text: string) => {
    for (const ch of text) await act(async () => app.mockInput.pressKey(ch))
    await act(async () => app.renderOnce())
    return app.captureCharFrame()
  }
  const click = async (x: number, y: number) => {
    await act(async () => app.mockMouse.click(x, y))
    await act(async () => app.renderOnce())
    return app.captureCharFrame()
  }
  const scroll = async (x: number, y: number, direction: "up" | "down") => {
    await act(async () => app.mockMouse.scroll(x, y, direction))
    await act(async () => app.renderOnce())
    return app.captureCharFrame()
  }
  const resize = async (width: number, height: number) => {
    await act(async () => app.resize(width, height))
    await act(async () => app.renderOnce())
    return app.captureCharFrame()
  }
  const settle = async (ms = 400) => {
    await Bun.sleep(ms)
    await act(async () => app.renderOnce())
    return app.captureCharFrame()
  }
  const until = async (check: (text: string) => boolean, timeout = 2000) => {
    const start = Date.now()
    let text = ""
    while (Date.now() - start < timeout) {
      await act(async () => app.renderOnce())
      try {
        text = app.captureCharFrame()
        if (check(text)) return text
      } catch (error) {
        // OpenTUI cannot capture while a frame is being written. Try again.
        if (!String(error).includes("OutputBusy")) throw error
      }
      await Bun.sleep(25)
    }
    throw new Error(`condition not met within ${timeout}ms; frame:\n${text}`)
  }
  // Let the first listing and preview arrive, unless a test looks at the loading state.
  if (options.wait === false) await frame()
  else await until((text) => !text.includes("Loading..."), 4000)
  return {
    app, frame, press, type, click, scroll, resize, settle, until,
    quits: () => quits,
  }
}

async function spans(h: Harness) {
  await act(async () => h.app.renderOnce())
  return h.app.captureSpans()
}

function lineFor(text: string, needle: string): string {
  return text.split("\n").find((line) => line.includes(needle)) ?? ""
}

test("draws the header, footer and three panes", async () => {
  const { proj } = await tree()
  const h = await open(proj)
  const text = await h.frame()
  expect(text).toContain(basename(proj))
  expect(text).toContain("parent")
  expect(text).toContain("folder")
  expect(text).toContain("alpha.txt")
  expect(text).toContain("preview folder")
  expect(text).toContain("1/8")
  expect(text).not.toContain("marked")
  expect(text).toContain("drwx")
  await h.press("d")
  expect(await h.frame()).toContain("pending d")
  await h.press("escape")
  await h.press("W")
  expect(await h.frame()).toContain("Not supported yet: watch")
  await h.press("g", "t")
  const tabs = await h.frame()
  expect(tabs).toContain(" 1 proj  2 proj ")
})

test("resize drops panes and asks for room", async () => {
  const { proj } = await tree()
  const h = await open(proj)
  expect(await h.frame()).toContain("parent")
  const two = await h.resize(80, 20)
  expect(two).not.toContain("parent")
  expect(two).toContain("preview folder")
  expect(two).toContain("alpha.txt")
  const one = await h.resize(50, 20)
  expect(one).not.toContain("preview folder")
  expect(one).toContain("alpha.txt")
  const small = await h.resize(30, 8)
  expect(small).toContain("Need 40x10")
  expect(small).not.toContain("alpha.txt")
})

test("renders only rows that fit and keeps the cursor away from the edge", async () => {
  const root = await tempDir()
  const dir = join(root, "many")
  await mkdir(dir)
  await many(dir, 20)
  const h = await open(dir)
  const text = await h.frame()
  expect(text).toContain("file00.txt")
  expect(text).not.toContain("file19.txt")
  await h.press(...Array(13).fill("j"))
  const moved = await h.frame()
  expect(moved).toContain("file13.txt")
  expect(moved).toContain("file16.txt")
  const frame = await spans(h)
  const cursorLine = frame.lines[14]!
  expect(cursorLine.spans.some((span) => (span.attributes & 32) !== 0)).toBe(true)
})

test("draws icons, sizes, links and control characters safely", async () => {
  const root = await tempDir()
  const dir = join(root, "rows")
  await mkdir(dir)
  await mkdir(join(dir, "folder2"))
  await writeFile(join(dir, "alpha.txt"), "x".repeat(1536))
  await writeFile(join(dir, "image.png"), "png")
  await writeFile(join(dir, "doc.pdf"), "%PDF")
  await writeFile(join(dir, "archive.zip"), "PK")
  await writeFile(join(dir, "code.ts"), "code")
  await symlink("alpha.txt", join(dir, "shortcut"))
  await writeFile(join(dir, "bad\u0001name"), "bad")
  const h = await open(dir)
  const text = await h.frame()
  expect(text).toContain("\uf07b folder2")
  expect(text).toContain("\uf1c5 image.png")
  expect(text).toContain("\uf1c1 doc.pdf")
  expect(text).toContain("\uf1c6 archive.zip")
  expect(text).toContain("\uf1c9 code.ts")
  expect(text).toContain("\uf15c alpha.txt")
  expect(text).toContain("1.5K")
  expect(lineFor(text, "shortcut")).toContain("shortcut@")
  expect(text).toContain("bad\ufffdname")
})

test("marks rows with * and dims cut rows", async () => {
  const { proj } = await tree()
  const h = await open(proj)
  const before = await h.frame()
  expect(lineFor(before, "folder")).not.toContain("*")
  await h.press("v")
  const marked = await h.frame()
  expect(marked).toContain("*\uf07b folder")
  await h.press("d", "d")
  const cut = await spans(h)
  const folderLine = cut.lines.find((line) => line.spans.some((span) => span.text.includes("folder")))
  expect(folderLine?.spans.some((span) => (span.attributes & 2) !== 0)).toBe(true)
  expect(await h.frame()).toMatch(/1 (cut|copied)/)
})

test("keeps every colour in the theme and renders markdown", async () => {
  const sources = ["src/ui/app.tsx", "src/ui/pane.tsx", "src/ui/preview-pane.tsx"]
  for (const source of sources) {
    const text = await Bun.file(source).text()
    expect(text).not.toMatch(/#[0-9a-fA-F]{3,8}/)
  }
  const { proj } = await tree()
  const { deps } = makeDeps({
    preview: async () => ({ kind: "markdown", text: "# Project\n\nA body with **bold** text." }),
  })
  const h = await open(proj, { deps, select: join(proj, "alpha.txt") })
  const text = await h.settle()
  expect(text).toContain("Project")
  expect(text).toContain("A body")
})

test("preview waits, shows loading, reports errors and ignores late results", async () => {
  const { proj } = await tree()
  const h = await open(proj, { select: join(proj, "alpha.txt"), wait: false })
  expect(await h.frame()).toContain("Loading...")
  expect(await h.settle()).toContain("preview alpha.txt")

  const root = await tempDir()
  const failing = join(root, "failing")
  await mkdir(failing)
  await writeFile(join(failing, "broken.txt"), "no")
  const { deps } = makeDeps({
    preview: async () => {
      throw new Error("cannot read file")
    },
  })
  const failingHarness = await open(failing, { deps, select: join(failing, "broken.txt") })
  expect(await failingHarness.settle()).toContain("cannot read file")

  const lateRoot = await tempDir()
  const lateDir = join(lateRoot, "late")
  await mkdir(lateDir)
  await writeFile(join(lateDir, "first.txt"), "1")
  await writeFile(join(lateDir, "second.txt"), "2")
  let releaseFirst: (preview: Preview) => void = () => {}
  let releaseSecond: (preview: Preview) => void = () => {}
  const late = makeDeps({
    preview: async (entry) => new Promise<Preview>((resolve) => {
      if (basename(entry.path) === "first.txt") releaseFirst = resolve
      else releaseSecond = resolve
    }),
  })
  const lateHarness = await open(lateDir, { deps: late.deps, select: join(lateDir, "first.txt"), wait: false })
  await lateHarness.settle()
  expect(late.calls.preview).toContain(join(lateDir, "first.txt"))
  await lateHarness.press("j")
  await lateHarness.settle()
  expect(late.calls.preview).toContain(join(lateDir, "second.txt"))
  releaseSecond({ kind: "text", lines: [[{ text: "SECOND PREVIEW" }]] })
  await Bun.sleep(40)
  await act(async () => lateHarness.app.renderOnce())
  releaseFirst({ kind: "text", lines: [[{ text: "FIRST PREVIEW" }]] })
  await Bun.sleep(40)
  const text = await lateHarness.frame()
  expect(text).toContain("SECOND PREVIEW")
  expect(text).not.toContain("FIRST PREVIEW")
})

test("the console takes all letters, runs lines and recalls history", async () => {
  const { proj } = await tree()
  const h = await open(proj)
  const opened = await h.press(":")
  expect(opened).toContain("enter run")
  expect(await h.type("q")).toContain(":q")
  expect(h.quits()).toBe(0)
  await h.press("escape")
  expect(await h.frame()).not.toContain(":q")
  await h.press("q")
  expect(h.quits()).toBe(1)
})

test("enter runs the console line and escape closes it", async () => {
  const { proj } = await tree()
  const h = await open(proj)
  await h.press(":")
  await h.type("quit")
  await h.press("enter")
  expect(h.quits()).toBe(1)
})

test("filter updates while typing and escape restores it", async () => {
  const { proj } = await tree()
  const h = await open(proj)
  const opened = await h.press("z", "f")
  expect(opened).toContain("filter")
  const filtered = await h.type("al")
  expect(filtered).toContain("alpha.txt")
  expect(filtered).not.toContain("keep.txt")
  expect(filtered).toContain("filter al")
  await h.press("escape")
  expect(await h.frame()).toContain("keep.txt")
  await h.press("z", "f")
  await h.type("al")
  await h.press("enter")
  await h.press(":")
  const recalled = await h.press("up")
  expect(recalled).toContain("filter al")
})

test("delete always asks and only y confirms", async () => {
  const { proj } = await tree()
  const { deps, calls } = makeDeps()
  const h = await open(proj, { deps })
  const asked = await h.press("d", "D")
  expect(asked).toContain('Permanently delete "folder"? y/n')
  await h.press("n")
  expect(calls.remove.length).toBe(0)
  expect(await h.frame()).not.toContain("y/n")
  expect(await h.frame()).toContain("folder")

  const again = await h.press("d", "D")
  expect(again).toContain("y/n")
  await h.press("y")
  const done = await h.until((text) => text.includes("1/7"))
  expect(done).toContain("alpha.txt")
  expect(calls.remove.length).toBe(1)
  expect(calls.remove[0]).toContain(join(proj, "folder"))
})

test("delete names the count and first five items", async () => {
  const { proj } = await tree()
  const { deps } = makeDeps()
  const h = await open(proj, { deps })
  await h.press("V")
  const asked = await h.press("d", "D")
  expect(asked).toContain("8 items")
  expect(asked).toContain("alpha.txt")
  await h.press("n")
  expect(await h.frame()).not.toContain("y/n")
})

test("overwrite paste asks and names the files it replaces", async () => {
  const { proj } = await tree()
  const { deps, calls } = makeDeps()
  const h = await open(proj, { deps })
  await h.press("y", "y")
  expect(await h.frame()).toMatch(/1 (cut|copied)/)
  const asked = await h.press("P")
  expect(asked).toContain('Overwrite "folder"? y/n')
  await h.press("n")
  expect(calls.copy.length).toBe(0)
})

test("cut paste moves files, empties the buffer and reloads", async () => {
  const { root, proj } = await tree()
  const { deps, calls } = makeDeps()
  const h = await open(proj, { deps, select: join(proj, "keep.txt") })
  await h.press("d", "d")
  expect(await h.frame()).toMatch(/1 (cut|copied)/)
  await h.press("h")
  await h.press("g", "g")
  await h.press("l")
  await h.until((text) => text.includes("inner.txt") || text.includes("Nothing here"))
  await h.press("p", "p")
  const done = await h.until((text) => text.includes("keep.txt") && !text.includes("1 cut"))
  expect(done).toContain("keep.txt")
  expect(calls.move.length).toBe(1)
  expect(calls.move[0]![0]).toEqual([join(proj, "keep.txt")])
  expect(calls.move[0]![1]).toBe(join(root, "folder"))
})

test("a rename reloads the column and a failed shell stays open", async () => {
  const { proj } = await tree()
  const { deps, calls } = makeDeps()
  const h = await open(proj, { deps, select: join(proj, "keep.txt") })
  await h.press("c", "w")
  await h.type("renamed.txt")
  await h.press("enter")
  const renamed = await h.until((text) => text.includes("renamed.txt") && !text.includes("keep.txt"))
  expect(renamed).toContain("renamed.txt")
  expect(calls.rename.length).toBe(1)
  expect(calls.rename[0]![1]).toBe("renamed.txt")
  await h.press(":")
  await h.type("shell fail")
  await h.press("enter")
  const failed = await h.until((text) => text.includes("Exited with 3"))
  expect(failed).toContain("Exited with 3")
  expect(failed).toContain("alpha.txt")
})

test("file operation errors go to the footer and the app stays open", async () => {
  const { proj } = await tree()
  const { deps, calls } = makeDeps({
    ops: {
      remove: async (paths) => {
        calls.remove.push(paths)
        throw new Error("permission denied")
      },
    },
  } as Patches)
  const h = await open(proj, { deps })
  await h.press("d", "D")
  await h.press("y")
  const text = await h.until((value) => value.includes("permission denied"))
  expect(text).toContain("permission denied")
  expect(text).toContain("alpha.txt")
  expect(h.quits()).toBe(0)
})

test("ignores a second file operation while one runs", async () => {
  const { proj } = await tree()
  let release: () => void = () => {}
  let removes = 0
  const { deps } = makeDeps({
    ops: {
      remove: async () => {
        removes++
        await new Promise<void>((resolve) => { release = resolve })
      },
    },
  } as Patches)
  const h = await open(proj, { deps })
  await h.press("d", "D")
  await h.press("y")
  const second = await h.press("d", "D")
  expect(second).not.toContain("y/n")
  expect(removes).toBe(1)
  release()
  await h.settle(200)
})

test("idle reload adds new files without moving the cursor", async () => {
  const { proj } = await tree()
  const h = await open(proj)
  expect(await h.frame()).toContain("1/8")
  await writeFile(join(proj, "appeared.txt"), "new")
  await Bun.sleep(2200)
  const text = await h.frame()
  expect(text).toContain("appeared.txt")
  expect(text).toContain("1/9")
})

test("the mouse selects, opens, scrolls and clicks the path", async () => {
  const { root, proj } = await tree()
  const { deps, calls } = makeDeps()
  const h = await open(proj, { deps, width: 80 })
  const text = await h.frame()
  expect(text).not.toContain("parent-only.txt")

  const wheeled = await h.scroll(10, 5, "down")
  expect(wheeled).toContain("4/8")
  await h.press("g", "g")

  const selected = await h.click(10, 4)
  expect(selected).toContain("4/8")
  expect(selected).toContain("-rw")
  const opened = await h.click(10, 4)
  expect(opened).toContain("4/8")
  expect(calls.open).toContain(join(proj, "code.ts"))

  await h.click(10, 1)
  await h.click(10, 1)
  expect(await h.frame()).toContain("inner.txt")

  await h.click(8, 0)
  await h.settle()
  const after = await h.frame()
  expect(after).toContain("parent-only.txt")
  expect(after.split("\n")[0]!.trim()).toBe(root)
})

test("the wheel scrolls the preview", async () => {
  const { proj } = await tree()
  const lines = Array.from({ length: 40 }, (_, i) => [{ text: `line ${i}` }])
  const { deps, calls } = makeDeps({
    preview: async () => ({ kind: "text", lines }),
  })
  const h = await open(proj, { deps, width: 80 })
  await h.settle()
  expect(await h.frame()).toContain("line 0")
  for (let i = 0; i < 3; i++) await h.scroll(50, 5, "down")
  const scrolled = await h.frame()
  expect(scrolled).toContain("line 9")
  expect(scrolled).not.toContain("line 0")
  expect(calls.preview.length).toBeGreaterThan(0)
})

test("mouse toggles off with zm", async () => {
  const { proj } = await tree()
  const { deps, calls } = makeDeps()
  const h = await open(proj, { deps })
  await h.press("z", "m")
  expect(calls.setMouse).toEqual([false])
  await h.press("z", "m")
  expect(calls.setMouse).toEqual([false, true])
})

test("help lists the keys and quits close a tab first", async () => {
  const { proj } = await tree()
  const h = await open(proj)
  const help = await h.press("?")
  expect(help).toContain("move down")
  const scrolled = await h.scroll(10, 6, "down")
  expect(scrolled).toContain("cw")
  await h.press("escape")
  expect(await h.frame()).toContain("alpha.txt")
  await h.press("g", "t")
  expect(await h.frame()).toContain(" 1 proj ")
  await h.press("q")
  expect(h.quits()).toBe(0)
  expect(await h.frame()).toContain("alpha.txt")
  await h.press("q")
  expect(h.quits()).toBe(1)
})

test("typing in the middle of a rename keeps the cursor there", async () => {
  const { proj } = await tree()
  const { deps, calls } = makeDeps()
  const h = await open(proj, { deps, select: join(proj, "keep.txt") })
  await h.press("I")
  await h.type("ab")
  await h.press("enter")
  await h.until((text) => text.includes("abkeep.txt"))
  expect(calls.rename[0]![1]).toBe("abkeep.txt")
})

test("the next command clears an old message", async () => {
  const { proj } = await tree()
  const h = await open(proj)
  expect(await h.press("W")).toContain("Not supported yet: watch")
  const text = await h.press("j")
  expect(text).not.toContain("Not supported yet")
  expect(text).toContain("2/8")
})

test("an unread directory says loading, not empty", async () => {
  const { proj } = await tree()
  const { deps } = makeDeps({ lists: () => new Promise(() => {}) })
  const text = await (await open(proj, { deps, wait: false })).frame()
  expect(text).toContain("Loading...")
  expect(text).not.toContain("Nothing here")
})

test("overwrite asks before replacing a broken link", async () => {
  const { root, proj } = await tree()
  await symlink("missing", join(root, "keep.txt"))
  const { deps, calls } = makeDeps()
  const h = await open(proj, { deps, select: join(proj, "keep.txt") })
  await h.press("y", "y")
  await h.press("h")
  await h.settle()
  await h.press("P")
  expect(await h.settle()).toContain('Overwrite "keep.txt"? y/n')
  expect(calls.copy.length).toBe(0)
})
