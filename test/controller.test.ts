import { afterEach, expect, test } from "bun:test"
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { basename, join } from "node:path"
import { Controller } from "../src/ui/controller.ts"
import type { ControllerProps } from "../src/ui/controller.ts"
import { DEFAULTS, KeyMap } from "../src/config.ts"
import { arrange, listDir, ops as fileOps } from "../src/files.ts"
import type { Command, Deps, Entry, FileOps, LoadedConfig, Preview } from "../src/types.ts"

const parse = (line: string): Command => {
  switch (line) {
    case "move down": return { type: "move", dx: 0, dy: 1, pages: false }
    case "move up": return { type: "move", dx: 0, dy: -1, pages: false }
    case "move left": return { type: "move", dx: -1, dy: 0, pages: false }
    case "move right": return { type: "move", dx: 1, dy: 0, pages: false }
    case "cut": return { type: "buffer", op: "cut", mode: "set" }
    case "copy": return { type: "buffer", op: "copy", mode: "set" }
    case "uncut": return { type: "uncut" }
    case "delete": return { type: "delete" }
    case "paste": return { type: "paste", overwrite: false }
    case "paste overwrite": return { type: "paste", overwrite: true }
    case "mark": return { type: "mark", all: false, value: "toggle" }
    case "mark all": return { type: "mark", all: true, value: "toggle" }
    case "tab new": return { type: "tab-new" }
    case "reload": return { type: "reload" }
    case "reload config": return { type: "reload-config" }
    case "reset": return { type: "reset" }
    case "abort": return { type: "abort" }
    case "yank path": return { type: "yank", what: "path" }
    case "yank dir": return { type: "yank", what: "dir" }
    case "yank name": return { type: "yank", what: "name" }
    case "edit": return { type: "edit" }
    case "fzf": return { type: "fzf" }
    case "shell fail": return { type: "shell", line: "false", flags: "" }
    case "set mouse": return { type: "set", key: "mouse", value: "toggle" }
    case "set preview files off": return { type: "set", key: "previewFiles", value: "false" }
    case "unsupported watch": return { type: "unsupported", line: "watch" }
    case "console": return { type: "console", text: "" }
    case "console rename ": return { type: "console", text: "rename " }
    case "console filter ": return { type: "console", text: "filter " }
    case "rename-prompt start": return { type: "rename-prompt", at: "start" }
    case "rename-prompt stem": return { type: "rename-prompt", at: "stem" }
    case "rename-prompt end": return { type: "rename-prompt", at: "end" }
    case "bookmark enter a": return { type: "bookmark", op: "enter", key: "a" }
    case "bookmark set a": return { type: "bookmark", op: "set", key: "a" }
    case "help": return { type: "help" }
    case "quit": return { type: "quit", all: false }
    case "quit all": return { type: "quit", all: true }
    default: break
  }
  if (line.startsWith("cd -r ")) return { type: "cd", path: line.slice(6), resolve: true }
  if (line.startsWith("cd ")) return { type: "cd", path: line.slice(3), resolve: false }
  if (line.startsWith("console ")) return { type: "console", text: line.slice(8) }
  if (line.startsWith("filter ")) return { type: "filter", pattern: line.slice(7) }
  if (line.startsWith("chain ")) {
    return { type: "chain", commands: line.slice(6).split(";").map((part) => parse(part.trim())) }
  }
  if (line.startsWith("open-with ")) return { type: "open-with", app: line.slice(10), flags: "" }
  return { type: "unsupported", line }
}

const BINDINGS: [string, string][] = [
  ["j", "move down"], ["k", "move up"], ["h", "move left"], ["l", "move right"],
  ["dd", "cut"], ["dD", "delete"], ["yy", "copy"], ["pp", "paste"], ["P", "paste overwrite"],
  ["v", "mark"], ["V", "mark all"], ["u", "uncut"], ["r", "reload"], ["q", "quit"], ["Q", "quit all"],
  ["?", "help"], [":", "console"], ["cw", "console rename "], ["zf", "console filter "],
  ["zm", "set mouse"], ["t", "tab new"], ["W", "unsupported watch"], ["X", "set preview files off"],
  ["R", "reload config"], ["Z", "reset"], ["A", "abort"], ["yp", "yank path"], ["yd", "yank dir"],
  ["yn", "yank name"], ["E", "edit"], ["F", "fzf"], ["S", "shell fail"],
  ["cs", "rename-prompt start"], ["cS", "rename-prompt stem"], ["ce", "rename-prompt end"],
  ["ba", "bookmark enter a"], ["bs", "bookmark set a"], ["C", "chain move down; move down"],
  ["<f1>", "open-with app"],
]

function makeConfig(settings = DEFAULTS): LoadedConfig {
  const keys = new KeyMap()
  for (const [key, line] of BINDINGS) keys.bind(key, line)
  return { settings: { ...settings, columnRatios: [...settings.columnRatios] }, keys, unsupported: [] }
}

function makeEntry(path: string, options: Partial<Entry> = {}): Entry {
  const name = basename(path)
  return {
    name, path, isDir: false, isLink: false, broken: false,
    size: 10, mode: 0o100644, mtimeMs: 1000, ctimeMs: 1000, atimeMs: 1000,
    ...options,
  }
}

interface Calls {
  list: string[]
  preview: string[]
  open: string[]
  edit: string[]
  shell: [string, string, string][]
  pick: string[]
  yank: string[]
  setMouse: boolean[]
  remove: string[][]
  copy: [string[], string, boolean][]
  move: [string[], string, boolean][]
  rename: [string, string][]
  bookmarkGet: string[]
  bookmarkSet: [string, string][]
  reload: number
}

interface Overrides {
  lists?: (dir: string) => Promise<Entry[]>
  preview?: Deps["preview"]
  open?: Deps["open"]
  edit?: Deps["edit"]
  shell?: Deps["shell"]
  pick?: Deps["pick"]
  yank?: Deps["yank"]
  reloadConfig?: Deps["reloadConfig"]
  ops?: Partial<FileOps>
  bookmarkGet?: Deps["bookmarks"]["get"]
}

function makeDeps(settings: LoadedConfig, overrides: Overrides = {}): { deps: Deps; calls: Calls } {
  const calls: Calls = {
    list: [], preview: [], open: [], edit: [], shell: [], pick: [], yank: [], setMouse: [],
    remove: [], copy: [], move: [], rename: [], bookmarkGet: [], bookmarkSet: [], reload: 0,
  }
  const deps: Deps = {
    list: async (dir) => {
      calls.list.push(dir)
      return overrides.lists ? overrides.lists(dir) : []
    },
    preview: async (entry, s, signal) => {
      calls.preview.push(entry.path)
      return overrides.preview ? overrides.preview(entry, s, signal) : { kind: "none" }
    },
    ops: {
      copy: async (sources, dir, overwrite) => {
        calls.copy.push([sources, dir, overwrite])
        return overrides.ops?.copy ? overrides.ops.copy(sources, dir, overwrite) : sources
      },
      move: async (sources, dir, overwrite) => {
        calls.move.push([sources, dir, overwrite])
        return overrides.ops?.move ? overrides.ops.move(sources, dir, overwrite) : sources
      },
      remove: async (paths) => {
        calls.remove.push(paths)
        return overrides.ops?.remove ? overrides.ops.remove(paths) : undefined
      },
      rename: async (path, name) => {
        calls.rename.push([path, name])
        return overrides.ops?.rename ? overrides.ops.rename(path, name) : join(join(path, ".."), name)
      },
      touch: async (dir, name) => {
        return overrides.ops?.touch ? overrides.ops.touch(dir, name) : join(dir, name)
      },
      mkdir: async (dir, name) => {
        return overrides.ops?.mkdir ? overrides.ops.mkdir(dir, name) : join(dir, name)
      },
    },
    bookmarks: {
      get: async (key) => {
        calls.bookmarkGet.push(key)
        return overrides.bookmarkGet ? overrides.bookmarkGet(key) : undefined
      },
      set: async (key, path) => {
        calls.bookmarkSet.push([key, path])
      },
      unset: async () => {},
    },
    shell: async (line, cwd, flags) => {
      calls.shell.push([line, cwd, flags])
      return overrides.shell ? overrides.shell(line, cwd, flags) : 0
    },
    open: async (path) => {
      calls.open.push(path)
      return overrides.open ? overrides.open(path) : 0
    },
    edit: async (path) => {
      calls.edit.push(path)
      return overrides.edit ? overrides.edit(path) : 0
    },
    pick: async (cwd) => {
      calls.pick.push(cwd)
      return overrides.pick ? overrides.pick(cwd) : undefined
    },
    yank: (text) => {
      calls.yank.push(text)
      return overrides.yank ? overrides.yank(text) : true
    },
    setMouse: (on) => { calls.setMouse.push(on) },
    reloadConfig: async () => {
      calls.reload++
      return overrides.reloadConfig ? overrides.reloadConfig() : settings
    },
  }
  return { deps, calls }
}

const temps: string[] = []

async function tempDir(prefix = "ranger-controller-"): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  temps.push(dir)
  return dir
}

afterEach(async () => {
  await Promise.all(temps.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

function press(controller: Controller, keys: string): void {
  if (keys.startsWith("<")) { controller.key(keys); return }
  for (const ch of keys) controller.key(ch)
}

async function until(check: () => boolean, timeout = 1500): Promise<void> {
  const start = Date.now()
  while (!check()) {
    if (Date.now() - start > timeout) throw new Error("condition not met")
    await Bun.sleep(10)
  }
}

function make(cwd: string, deps: Deps, options: {
  config?: LoadedConfig
  select?: string
  parse?: (line: string) => Command
  expand?: ControllerProps["expand"]
  onQuit?: () => void
} = {}): Controller {
  const config = options.config ?? makeConfig()
  return new Controller({
    deps, config, cwd, select: options.select, arrange,
    parse: options.parse ?? parse,
    expand: options.expand ?? ((text, ctx) => { capture.push(ctx); return `${text}:expanded` }),
    onQuit: options.onQuit ?? (() => { quits++ }),
  })
}

const capture: { current?: string; selected: string[]; dir: string }[] = []
let quits = 0

test("start lists cwd and parent, drops stale listings, and reports listing errors", async () => {
  const cwd = "/alpha"
  const entries: Record<string, Entry[]> = {
    "/": [makeEntry("/alpha", { isDir: true }), makeEntry("/beta", { isDir: true })],
    "/alpha": [makeEntry("/alpha/one.txt"), makeEntry("/alpha/sub", { isDir: true })],
    "/alpha/sub": [makeEntry("/alpha/sub/inner.txt")],
  }
  const deferred: { resolve: (entries: Entry[]) => void }[] = []
  let controlled = false
  const { deps, calls } = makeDeps(makeConfig(), {
    lists: async (dir) => {
      if (controlled && dir === "/alpha") {
        return await new Promise<Entry[]>((resolve) => { deferred.push({ resolve }) })
      }
      if (dir === "/bad") throw new Error("boom")
      return entries[dir] ?? []
    },
  })
  const controller = make(cwd, deps, { select: "/alpha/one.txt" })
  controller.start()
  await until(() => calls.list.includes("/alpha") && calls.list.includes("/") && calls.preview.includes("/alpha/one.txt"))
  expect(controller.getView().state.dirs.get("/alpha")?.length).toBe(2)
  expect(controller.getView().state.dirs.get("/")?.length).toBe(2)

  controller.click("/alpha/sub")
  controller.key("l")
  await until(() => calls.list.includes("/alpha/sub") && calls.list.includes("/alpha"))
  await until(() => controller.getView().preview.path === "/alpha/sub/inner.txt")

  controlled = true
  controller.key("r")
  controller.key("r")
  await until(() => deferred.length === 2)
  deferred[1]!.resolve([makeEntry("/alpha/newer.txt")])
  await until(() => controller.getView().state.dirs.get("/alpha")?.[0]?.name === "newer.txt")
  deferred[0]!.resolve([makeEntry("/alpha/older.txt")])
  await Bun.sleep(20)
  expect(controller.getView().state.dirs.get("/alpha")?.[0]?.name).toBe("newer.txt")

  controller.goto("/bad")
  await until(() => calls.list.filter((dir) => dir === "/bad").length > 0 && controller.getView().message === "boom")
})

test("preview waits, aborts, ignores late results, and restarts only on change", async () => {
  const cwd = "/p"
  const entries: Record<string, Entry[]> = {
    "/": [makeEntry("/p", { isDir: true })],
    "/p": [makeEntry("/p/a.txt"), makeEntry("/p/b.txt")],
  }
  const release: Record<string, (value: Preview) => void> = {}
  const { deps, calls } = makeDeps(makeConfig(), {
    lists: async (dir) => entries[dir] ?? [],
    preview: async (entry) => await new Promise<Preview>((resolve) => { release[entry.path] = resolve }),
  })
  const controller = make(cwd, deps, { select: "/p/a.txt" })
  controller.start()
  await until(() => calls.preview.includes("/p/a.txt"))
  expect(controller.getView().preview.loading).toBe(true)
  expect(controller.getView().preview.value).toEqual({ kind: "none" })

  controller.key("j")
  expect(controller.getView().preview.path).toBe("/p/b.txt")
  expect(controller.getView().preview.loading).toBe(true)
  await until(() => calls.preview.includes("/p/b.txt"))
  release["/p/b.txt"]!({ kind: "text", lines: [[{ text: "B" }]] })
  await Bun.sleep(20)
  release["/p/a.txt"]!({ kind: "text", lines: [[{ text: "A" }]] })
  await Bun.sleep(20)
  expect(controller.getView().preview.value).toEqual({ kind: "text", lines: [[{ text: "B" }]] })

  const count = calls.preview.length
  controller.key("r")
  await until(() => calls.list.filter((dir) => dir === "/p").length >= 2)
  await Bun.sleep(20)
  expect(calls.preview.length).toBe(count)

  controller.key("X")
  expect(controller.getView().state.settings.previewFiles).toBe(false)
  await until(() => calls.preview.length > count)
})

test("preview errors become info text", async () => {
  const cwd = "/p"
  const { deps } = makeDeps(makeConfig(), {
    lists: async (dir) => dir === "/p" ? [makeEntry("/p/a.txt")] : [],
    preview: async () => { throw new Error("cannot read file") },
  })
  const controller = make(cwd, deps)
  controller.start()
  await until(() => controller.getView().preview.value.kind === "info")
  expect(controller.getView().preview.value).toEqual({ kind: "info", text: "cannot read file" })
  expect(controller.getView().preview.loading).toBe(false)
})

test("keys show pending text, run matches with counts, and c-c aborts every mode", async () => {
  const cwd = "/p"
  const entries: Record<string, Entry[]> = {
    "/": [makeEntry("/p", { isDir: true })],
    "/p": ["a", "b", "c", "d"].map((name) => makeEntry(`/p/${name}.txt`)),
  }
  const { deps } = makeDeps(makeConfig(), { lists: async (dir) => entries[dir] ?? [] })
  const controller = make(cwd, deps, { select: "/p/a.txt" })
  controller.start()
  await until(() => controller.getView().state.dirs.get("/p")?.length === 4)

  controller.key("d")
  expect(controller.getView().pending).toBe("d")
  controller.key("d")
  expect(controller.getView().pending).toBe("")
  expect(controller.getView().state.buffer.paths).toEqual(["/p/a.txt"])

  controller.key("3")
  expect(controller.getView().pending).toBe("3")
  controller.key("j")
  expect(controller.getView().state.cursor.get("/p")).toBe("/p/d.txt")

  controller.key("d")
  controller.key("<c-c>")
  expect(controller.getView().pending).toBe("")
  expect(controller.getView().mode.kind).toBe("browse")
})

test("cd expands markers, home, relative paths and realpath after a directory check", async () => {
  const root = await tempDir()
  const sub = join(root, "sub")
  await mkdir(sub)
  await writeFile(join(sub, "inner.txt"), "inner")
  await writeFile(join(root, "file.txt"), "file")
  await symlink(sub, join(root, "link"))
  const { deps } = makeDeps(makeConfig(), { lists: async () => [] })
  const controller = make(root, deps, { select: join(root, "file.txt") })
  controller.start()

  controller.key(":")
  controller.submit("cd %d/sub")
  await until(() => controller.getView().state.tabs[0]!.cwd === sub)

  controller.key(":")
  controller.submit("cd -r ../link")
  await until(() => controller.getView().state.tabs[0]!.cwd === sub)

  controller.key(":")
  controller.submit("cd ../file.txt")
  await until(() => controller.getView().message.includes("Not a directory"))
})

test("file open, shell, edit and fzf go through deps and reload", async () => {
  const root = await tempDir()
  await writeFile(join(root, "f.txt"), "f")
  await mkdir(join(root, "sub"))
  await writeFile(join(root, "sub", "target.txt"), "t")
  const { deps, calls } = makeDeps(makeConfig(), {
    lists: (dir) => listDir(dir),
    pick: async () => "sub/target.txt",
    shell: async () => 3,
  })
  const controller = make(root, deps, { select: join(root, "f.txt") })
  controller.start()
  await until(() => controller.getView().state.dirs.get(root)?.length === 2)

  controller.key("l")
  await until(() => calls.open.includes(join(root, "f.txt")))
  controller.key("E")
  await until(() => calls.edit.includes(join(root, "f.txt")))

  controller.key("S")
  await until(() => calls.shell.length === 1 && controller.getView().message === "Exited with 3")
  expect(calls.shell[0]![1]).toBe(root)
  expect(calls.shell[0]![0]).toBe("false:expanded")
  expect(capture.at(-1)).toEqual({ current: join(root, "f.txt"), selected: [join(root, "f.txt")], dir: root })

  controller.key("F")
  await until(() => controller.getView().state.tabs[0]!.cwd === join(root, "sub"))
  await until(() => controller.getView().state.cursor.get(join(root, "sub")) === join(root, "sub", "target.txt"))
  expect(calls.pick).toContain(root)

  controller.key("<f1>")
  await until(() => calls.open.includes(join(root, "sub", "target.txt")))
})

test("console, rename prompt, live filter, history, submit and escape", async () => {
  const cwd = "/p"
  const entries: Record<string, Entry[]> = {
    "/": [makeEntry("/p", { isDir: true })],
    "/p": [makeEntry("/p/notes.tar.gz"), makeEntry("/p/alpha.txt")],
  }
  const { deps } = makeDeps(makeConfig(), { lists: async (dir) => entries[dir] ?? [] })
  quits = 0
  const controller = make(cwd, deps, { select: "/p/notes.tar.gz" })
  controller.start()
  await until(() => controller.getView().state.dirs.get("/p")?.length === 2)

  controller.key(":")
  expect(controller.getView().mode).toEqual({ kind: "console", text: "", cursor: 0 })
  controller.input("abc")
  expect(controller.getView().mode).toEqual({ kind: "console", text: "abc", cursor: 3 })
  controller.key("<esc>")
  expect(controller.getView().mode.kind).toBe("browse")

  press(controller, "cs")
  expect(controller.getView().mode).toEqual({ kind: "console", text: "rename notes.tar.gz", cursor: 7 })
  controller.key("<esc>")
  press(controller, "cS")
  expect(controller.getView().mode).toEqual({ kind: "console", text: "rename notes.tar.gz", cursor: 16 })
  controller.key("<esc>")
  press(controller, "ce")
  expect(controller.getView().mode).toEqual({ kind: "console", text: "rename notes.tar.gz", cursor: 19 })

  press(controller, "zf")
  controller.input("filter al")
  expect(controller.getView().state.filter).toBe("al")
  expect(controller.getView().mode).toEqual({ kind: "console", text: "filter al", cursor: 9 })
  controller.key("<esc>")
  expect(controller.getView().mode.kind).toBe("browse")
  expect(controller.getView().state.filter).toBe("")

  controller.key(":")
  controller.input("quit")
  controller.submit("quit")
  await until(() => quits === 1)
  expect(controller.getView().mode.kind).toBe("browse")
  controller.key(":")
  expect(controller.getView().mode).toEqual({ kind: "console", text: "", cursor: 0 })
  controller.key("<up>")
  expect(controller.getView().mode).toEqual({ kind: "console", text: "quit", cursor: 4 })
  controller.key("<down>")
  expect(controller.getView().mode).toEqual({ kind: "console", text: "", cursor: 0 })

  controller.key(":")
  controller.submit("delete")
  expect(controller.getView().mode.kind).toBe("confirm")
})

test("confirm questions name targets, freeze them, and only y confirms", async () => {
  const root = await tempDir()
  for (const name of ["a.txt", "b.txt"]) await writeFile(join(root, name), name)
  const { deps, calls } = makeDeps(makeConfig(), { lists: (dir) => listDir(dir) })
  const controller = make(root, deps, { select: join(root, "a.txt") })
  controller.start()
  await until(() => controller.getView().state.dirs.get(root)?.length === 2)

  press(controller, "dD")
  expect(controller.getView().mode).toEqual({
    kind: "confirm", title: 'Permanently delete "a.txt"?', names: ["a.txt"],
  })
  controller.click(join(root, "b.txt"))
  controller.key("y")
  await until(() => !controller.getView().busy && calls.remove.length === 1)
  expect(calls.remove[0]).toEqual([join(root, "a.txt")])

  const manyRoot = await tempDir()
  for (const name of ["a.txt", "b.txt", "c.txt", "d.txt", "e.txt", "f.txt", "g.txt"]) {
    await writeFile(join(manyRoot, name), name)
  }
  const many = make(manyRoot, makeDeps(makeConfig(), { lists: (dir) => listDir(dir) }).deps, {
    select: join(manyRoot, "a.txt"),
  })
  many.start()
  await until(() => many.getView().state.dirs.get(manyRoot)?.length === 7)
  many.key("V")
  press(many, "dD")
  const question = many.getView().mode
  expect(question.kind).toBe("confirm")
  if (question.kind === "confirm") {
    expect(question.title).toBe("Permanently delete 7 items?")
    expect(question.names).toEqual(["a.txt", "b.txt", "c.txt", "d.txt", "e.txt"])
  }
  many.key("x")
  expect(many.getView().mode.kind).toBe("browse")
  expect(many.getView().state.marked.size).toBe(7)

  const pasteRoot = await tempDir()
  await writeFile(join(pasteRoot, "a.txt"), "a")
  await writeFile(join(pasteRoot, "b.txt"), "b")
  await mkdir(join(pasteRoot, "empty"))
  const pasted = makeDeps(makeConfig(), { lists: (dir) => listDir(dir), ops: { copy: async () => [] } })
  const paste = make(pasteRoot, pasted.deps, { select: join(pasteRoot, "a.txt") })
  paste.start()
  await until(() => paste.getView().state.dirs.get(pasteRoot)?.length === 3)
  press(paste, "yy")
  paste.key("P")
  const asked = paste.getView().mode
  expect(asked.kind).toBe("confirm")
  if (asked.kind === "confirm") expect(asked.title).toBe('Overwrite "a.txt"?')
  paste.key("n")
  expect(pasted.calls.copy.length).toBe(0)

  paste.goto(join(pasteRoot, "empty"))
  await until(() => paste.getView().state.tabs[0]!.cwd === join(pasteRoot, "empty"))
  await until(() => paste.getView().state.dirs.get(join(pasteRoot, "empty"))?.length === 0)
  paste.key("P")
  await until(() => pasted.calls.copy.length === 1)
  expect(paste.getView().mode.kind).toBe("browse")
  expect(pasted.calls.copy[0]).toEqual([[join(pasteRoot, "a.txt")], join(pasteRoot, "empty"), true])
})

test("file operations set busy, reload, clear marks, select results and empty a cut", async () => {
  const root = await tempDir()
  await writeFile(join(root, "f.txt"), "f")
  await mkdir(join(root, "dest"))
  const { deps, calls } = makeDeps(makeConfig(), { lists: (dir) => listDir(dir), ops: fileOps })
  const controller = make(root, deps, { select: join(root, "f.txt") })
  controller.start()
  await until(() => controller.getView().state.dirs.get(root)?.length === 2)

  controller.key("v")
  expect(controller.getView().state.marked.has(join(root, "f.txt"))).toBe(true)
  press(controller, "dd")
  expect(controller.getView().state.buffer.paths).toEqual([join(root, "f.txt")])
  controller.goto(join(root, "dest"))
  await until(() => controller.getView().state.tabs[0]!.cwd === join(root, "dest"))
  press(controller, "pp")
  await until(() => !controller.getView().busy && controller.getView().state.buffer.paths.length === 0)
  expect(calls.move[0]).toEqual([[join(root, "f.txt")], join(root, "dest"), false])
  await until(() => controller.getView().state.cursor.get(join(root, "dest")) === join(root, "dest", "f.txt"))
  expect(controller.getView().state.marked.has(join(root, "f.txt"))).toBe(false)
  expect(await Bun.file(join(root, "dest", "f.txt")).text()).toBe("f")

  const second = await tempDir()
  await writeFile(join(second, "a.txt"), "a")
  await writeFile(join(second, "b.txt"), "b")
  let release: () => void = () => {}
  const slow = makeDeps(makeConfig(), {
    lists: (dir) => listDir(dir),
    ops: { remove: async () => { await new Promise<void>((resolve) => { release = resolve }) } },
  })
  const busy = make(second, slow.deps, { select: join(second, "a.txt") })
  busy.start()
  await until(() => busy.getView().state.dirs.get(second)?.length === 2)
  press(busy, "dD")
  busy.key("y")
  await until(() => busy.getView().busy)
  busy.key("V")
  press(busy, "dD")
  expect(busy.getView().message).toBe("A file operation is still running")
  expect(busy.getView().mode.kind).toBe("browse")
  expect(slow.calls.remove.length).toBe(1)
  release()
  await until(() => !busy.getView().busy)

  const third = await tempDir()
  await writeFile(join(third, "gone.txt"), "gone")
  const failing = makeDeps(makeConfig(), {
    lists: (dir) => listDir(dir),
    ops: { remove: async () => { throw new Error("permission denied") } },
  })
  const errors = make(third, failing.deps, { select: join(third, "gone.txt") })
  errors.start()
  await until(() => errors.getView().state.dirs.get(third)?.length === 1)
  press(errors, "dD")
  errors.key("y")
  await until(() => errors.getView().message === "permission denied" && !errors.getView().busy)
  expect(failing.calls.list.filter((dir) => dir === third).length).toBeGreaterThan(1)
  expect(errors.getView().state.dirs.get(third)?.length).toBe(1)
})

test("bookmarks, yank, config reload, mouse, reset, help, unsupported and chains", async () => {
  const cwd = "/p"
  const entries: Record<string, Entry[]> = {
    "/": [makeEntry("/p", { isDir: true })],
    "/p": ["a", "b", "c", "d"].map((name) => makeEntry(`/p/${name}.txt`, { size: 10 })),
  }
  const sizeConfig: LoadedConfig = makeConfig({ ...DEFAULTS, sort: "size" })
  const sizeKeys = sizeConfig.keys as KeyMap
  sizeKeys.bind("i", "move down")
  const { deps, calls } = makeDeps(makeConfig(), {
    lists: async (dir) => entries[dir] ?? [],
    reloadConfig: async () => sizeConfig,
  })
  quits = 0
  const controller = make(cwd, deps, { select: "/p/a.txt" })
  controller.start()
  await until(() => controller.getView().state.dirs.get("/p")?.length === 4)

  press(controller, "ba")
  await until(() => controller.getView().message === "No bookmark a")
  expect(calls.bookmarkGet).toEqual(["a"])
  press(controller, "bs")
  await until(() => calls.bookmarkSet.length === 1)
  expect(calls.bookmarkSet[0]).toEqual(["a", cwd])

  press(controller, "yp")
  expect(controller.getView().message).toBe("Yanked /p/a.txt")
  press(controller, "yd")
  expect(controller.getView().message).toBe("Yanked /p")
  press(controller, "yn")
  expect(controller.getView().message).toBe("Yanked a.txt")

  controller.key("R")
  await until(() => calls.reload === 1 && controller.getView().state.settings.sort === "size")
  controller.key("i")
  expect(controller.getView().state.cursor.get("/p")).toBe("/p/b.txt")

  press(controller, "zm")
  expect(calls.setMouse).toEqual([false])
  expect(controller.getView().state.settings.mouse).toBe(false)

  press(controller, "zf")
  controller.input("filter al")
  expect(controller.getView().state.filter).toBe("al")
  controller.key("<esc>")
  controller.key("v")
  expect(controller.getView().state.marked.size).toBe(1)
  controller.key("W")
  expect(controller.getView().message).toBe("Not supported yet: watch")
  const listCount = calls.list.length
  controller.key("Z")
  await until(() => calls.list.length > listCount)
  const reset = controller.getView()
  expect(reset.message).toBe("")
  expect(reset.state.filter).toBe("")
  expect(reset.state.marked.size).toBe(0)
  expect(reset.state.buffer.paths).toEqual([])

  controller.key("?")
  expect(controller.getView().mode.kind).toBe("help")
  controller.key("q")
  expect(controller.getView().mode.kind).toBe("browse")
  expect(quits).toBe(0)
  controller.key("?")
  controller.key("<esc>")
  expect(controller.getView().mode.kind).toBe("browse")

  const before = controller.getView().state.cursor.get("/p")
  const shown = controller.getView().state.dirs.get("/p") ?? []
  const index = shown.findIndex((entry) => entry.path === before)
  controller.key("C")
  expect(controller.getView().state.cursor.get("/p")).toBe(shown[Math.min(index + 2, shown.length - 1)]!.path)

  controller.key("d")
  controller.key("A")
  expect(controller.getView().pending).toBe("")
})

test("quit closes a tab first, quit all always quits, and busy refuses", async () => {
  const root = await tempDir()
  await writeFile(join(root, "a.txt"), "a")
  await writeFile(join(root, "b.txt"), "b")
  quits = 0
  const { deps } = makeDeps(makeConfig(), { lists: (dir) => listDir(dir) })
  const controller = make(root, deps, { select: join(root, "a.txt") })
  controller.start()
  await until(() => controller.getView().state.dirs.get(root)?.length === 2)

  controller.key("t")
  expect(controller.getView().state.tabs.length).toBe(2)
  controller.key("q")
  await until(() => controller.getView().state.tabs.length === 1)
  expect(quits).toBe(0)
  controller.key("q")
  await until(() => quits === 1)

  quits = 0
  controller.key("t")
  controller.key("Q")
  expect(quits).toBe(1)

  quits = 0
  let release: () => void = () => {}
  const slow = makeDeps(makeConfig(), {
    lists: (dir) => listDir(dir),
    ops: { remove: async () => { await new Promise<void>((resolve) => { release = resolve }) } },
  })
  const busy = make(root, slow.deps, { select: join(root, "a.txt") })
  busy.start()
  await until(() => busy.getView().state.dirs.get(root)?.length === 2)
  press(busy, "dD")
  busy.key("y")
  await until(() => busy.getView().busy)
  busy.key("q")
  expect(busy.getView().message).toBe("A file operation is still running")
  expect(quits).toBe(0)
  release()
  await until(() => !busy.getView().busy)
})

test("idle reloads, stop clears it, and no rejection escapes", async () => {
  const cwd = "/p"
  const entries: Record<string, Entry[]> = { "/": [makeEntry("/p", { isDir: true })], "/p": [makeEntry("/p/a.txt")] }
  const { deps, calls } = makeDeps(makeConfig(), { lists: async (dir) => entries[dir] ?? [] })
  const controller = make(cwd, deps, { select: "/p/a.txt" })
  controller.start()
  await until(() => calls.list.filter((dir) => dir === "/p").length >= 1)
  const before = calls.list.filter((dir) => dir === "/p").length
  await Bun.sleep(2100)
  expect(calls.list.filter((dir) => dir === "/p").length).toBeGreaterThan(before)
  controller.stop()
  const stopped = calls.list.filter((dir) => dir === "/p").length
  await Bun.sleep(2100)
  expect(calls.list.filter((dir) => dir === "/p").length).toBe(stopped)

  let aborted = false
  const pending = makeDeps(makeConfig(), {
    lists: async (dir) => dir === cwd ? [makeEntry("/p/a.txt")] : [],
    preview: async (entry, settings, signal) => await new Promise<Preview>((resolve, reject) => {
      signal.addEventListener("abort", () => { aborted = true; reject(new Error("aborted")) })
    }),
  })
  const previewing = make(cwd, pending.deps, { select: "/p/a.txt" })
  previewing.start()
  await until(() => pending.calls.preview.includes("/p/a.txt"))
  previewing.stop()
  await until(() => aborted)
  expect(previewing.getView().preview.loading).toBe(true)

  const broken = makeDeps(makeConfig(), {
    lists: async () => { throw new Error("list failed") },
    preview: async () => { throw new Error("preview failed") },
  })
  const failing = make(cwd, broken.deps)
  failing.start()
  await until(() => failing.getView().message === "list failed")
  failing.stop()
})
