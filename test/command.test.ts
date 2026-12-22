import { describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expand, parseCommand } from "../src/command.ts"

const root = join(import.meta.dir, "..")
const fixture = join(import.meta.dir, "fixtures/confdir")

async function cli(args: string[], cwd = root) {
  const child = Bun.spawn({
    cmd: [process.execPath, join(root, "src/cli.ts"), ...args],
    cwd,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  })
  const code = await child.exited
  return {
    code,
    out: await new Response(child.stdout).text(),
    err: await new Response(child.stderr).text(),
  }
}

function scratch(files: Record<string, string | null>, directory = "dir"): string {
  const base = mkdtempSync(join(tmpdir(), "ranger-tui-command-"))
  const dir = join(base, directory)
  mkdirSync(dir, { recursive: true })
  for (const [name, content] of Object.entries(files)) {
    const path = join(dir, name)
    if (content === null) mkdirSync(path, { recursive: true })
    else writeFileSync(path, content)
  }
  return dir
}

function stamp(dir: string, names: Record<string, number>): void {
  for (const [name, seconds] of Object.entries(names)) utimesSync(join(dir, name), seconds, seconds)
}

describe("rule: move", () => {
  test("move up=1", () => {
    expect(parseCommand("move up=1")).toEqual({ type: "move", dx: 0, dy: -1, pages: false })
  })

  test("move down=0.5 pages=True", () => {
    expect(parseCommand("move down=0.5 pages=True")).toEqual({
      type: "move", dx: 0, dy: 0.5, pages: true,
    })
  })

  test("move left=1 and move right=1", () => {
    expect(parseCommand("move left=1")).toEqual({ type: "move", dx: -1, dy: 0, pages: false })
    expect(parseCommand("move right=1")).toEqual({ type: "move", dx: 1, dy: 0, pages: false })
  })

  test("move to=-1 and move to=0", () => {
    expect(parseCommand("move to=-1")).toEqual({ type: "move", dx: 0, dy: 0, to: -1, pages: false })
    expect(parseCommand("move to=0")).toEqual({ type: "move", dx: 0, dy: 0, to: 0, pages: false })
  })

  test("move rejects an unnamed direction", () => {
    expect(parseCommand("move")).toEqual({ type: "unsupported", line: "move" })
    expect(parseCommand("move sideways")).toEqual({ type: "unsupported", line: "move sideways" })
    expect(parseCommand("move up=1 extra")).toEqual({ type: "unsupported", line: "move up=1 extra" })
    expect(parseCommand("move up=1 down=1")).toEqual({ type: "unsupported", line: "move up=1 down=1" })
    expect(parseCommand("move to=1.5")).toEqual({ type: "unsupported", line: "move to=1.5" })
  })
})

describe("rule: directories, tabs and history", () => {
  test("cd [-r] P", () => {
    expect(parseCommand("cd /tmp/x")).toEqual({ type: "cd", path: "/tmp/x", resolve: false })
    expect(parseCommand("cd -r /tmp/x")).toEqual({ type: "cd", path: "/tmp/x", resolve: true })
    expect(parseCommand("cd ~/Downloads")).toEqual({ type: "cd", path: "~/Downloads", resolve: false })
    expect(parseCommand("cd")).toEqual({ type: "unsupported", line: "cd" })
    expect(parseCommand("cd -x /tmp")).toEqual({ type: "unsupported", line: "cd -x /tmp" })
  })

  test("tab_new [P], tab_close", () => {
    expect(parseCommand("tab_new")).toEqual({ type: "tab-new" })
    expect(parseCommand("tab_new /tmp/x")).toEqual({ type: "tab-new", path: "/tmp/x" })
    expect(parseCommand("tab_close")).toEqual({ type: "tab-close" })
    expect(parseCommand("tab_close 2")).toEqual({ type: "unsupported", line: "tab_close 2" })
  })

  test("tab_move N, tab_open N, history_go N", () => {
    expect(parseCommand("tab_move 2")).toEqual({ type: "tab-move", by: 2 })
    expect(parseCommand("tab_move -1")).toEqual({ type: "tab-move", by: -1 })
    expect(parseCommand("tab_open 3")).toEqual({ type: "tab-open", n: 3 })
    expect(parseCommand("history_go -1")).toEqual({ type: "history", by: -1 })
    expect(parseCommand("tab_open x")).toEqual({ type: "unsupported", line: "tab_open x" })
  })
})

describe("rule: marks, buffer and paste", () => {
  test("mark_files options", () => {
    expect(parseCommand("mark_files")).toEqual({ type: "mark", all: false, value: "toggle" })
    expect(parseCommand("mark_files toggle=True")).toEqual({ type: "mark", all: false, value: "toggle" })
    expect(parseCommand("mark_files all=True")).toEqual({ type: "mark", all: true, value: "toggle" })
    expect(parseCommand("mark_files val=False")).toEqual({ type: "mark", all: false, value: false })
    expect(parseCommand("mark_files all=True val=True")).toEqual({ type: "mark", all: true, value: true })
    expect(parseCommand("mark_files toggle=True val=True")).toEqual({
      type: "unsupported", line: "mark_files toggle=True val=True",
    })
  })

  test("copy and cut modes", () => {
    expect(parseCommand("copy")).toEqual({ type: "buffer", op: "copy", mode: "set" })
    expect(parseCommand("copy mode=add")).toEqual({ type: "buffer", op: "copy", mode: "add" })
    expect(parseCommand("cut")).toEqual({ type: "buffer", op: "cut", mode: "set" })
    expect(parseCommand("cut mode=remove")).toEqual({ type: "buffer", op: "cut", mode: "remove" })
    expect(parseCommand("cut mode=toggle")).toEqual({ type: "buffer", op: "cut", mode: "toggle" })
    expect(parseCommand("cut mode=nope")).toEqual({ type: "unsupported", line: "cut mode=nope" })
    expect(parseCommand("uncut")).toEqual({ type: "uncut" })
  })

  test("paste, delete and console delete", () => {
    expect(parseCommand("paste")).toEqual({ type: "paste", overwrite: false })
    expect(parseCommand("paste overwrite=True")).toEqual({ type: "paste", overwrite: true })
    expect(parseCommand("delete")).toEqual({ type: "delete" })
    expect(parseCommand("console delete")).toEqual({ type: "delete" })
    expect(parseCommand("delete x")).toEqual({ type: "unsupported", line: "delete x" })
  })
})

describe("rule: console, rename", () => {
  test("console text keeps %space and %%", () => {
    expect(parseCommand("console cd%space")).toEqual({ type: "console", text: "cd " })
    expect(parseCommand("console echo 100%%")).toEqual({ type: "console", text: "echo 100%" })
    expect(parseCommand("console %%space")).toEqual({ type: "console", text: "%space" })
    expect(parseCommand("console find%space*.ts")).toEqual({ type: "console", text: "find *.ts" })
  })

  test("rename X, rename_append", () => {
    expect(parseCommand("rename new name.txt")).toEqual({ type: "rename", to: "new name.txt" })
    expect(parseCommand("rename_append")).toEqual({ type: "rename-prompt", at: "stem" })
    expect(parseCommand("rename_append -a")).toEqual({ type: "unsupported", line: "rename_append -a" })
  })

  test("eval open_console rename becomes a rename-prompt", () => {
    const end = { type: "rename-prompt", at: "end" } as const
    const start = { type: "rename-prompt", at: "start" } as const
    expect(parseCommand(`eval fm.open_console('rename ' + fm.thisfile.relative_path)`)).toEqual(end)
    expect(parseCommand(`eval fm.open_console('rename ' + fm.thisfile.relative_path), position=7`)).toEqual(start)
    expect(parseCommand(`eval fm.open_console("rename " + fm.thisfile.relative_path)`)).toEqual(end)
    expect(parseCommand("eval print('x')")).toEqual({ type: "unsupported", line: "eval print('x')" })
  })
})

describe("rule: files and programs", () => {
  test("touch, mkdir, edit and fzf_select", () => {
    expect(parseCommand("touch notes.txt")).toEqual({ type: "touch", name: "notes.txt" })
    expect(parseCommand("mkdir sub")).toEqual({ type: "mkdir", name: "sub" })
    expect(parseCommand("edit")).toEqual({ type: "edit" })
    expect(parseCommand("fzf_select")).toEqual({ type: "fzf" })
    expect(parseCommand("touch")).toEqual({ type: "unsupported", line: "touch" })
  })

  test("shell flags and line", () => {
    expect(parseCommand("shell echo hi")).toEqual({ type: "shell", line: "echo hi", flags: "" })
    expect(parseCommand("shell -f chmod u+x %s")).toEqual({ type: "shell", line: "chmod u+x %s", flags: "f" })
    expect(parseCommand("shell -ps cat %f")).toEqual({ type: "shell", line: "cat %f", flags: "ps" })
    expect(parseCommand("shell -x ls")).toEqual({ type: "unsupported", line: "shell -x ls" })
    expect(parseCommand("shell")).toEqual({ type: "unsupported", line: "shell" })
  })

  test("open_with program and flags", () => {
    expect(parseCommand("open_with rifle")).toEqual({ type: "open-with", app: "rifle", flags: "" })
    expect(parseCommand("open_with zathura -f")).toEqual({ type: "open-with", app: "zathura", flags: "f" })
    expect(parseCommand("open_with")).toEqual({ type: "unsupported", line: "open_with" })
    expect(parseCommand("open_with zathura extra")).toEqual({
      type: "unsupported", line: "open_with zathura extra",
    })
  })
})

describe("rule: settings", () => {
  test("set key! toggles a boolean", () => {
    expect(parseCommand("set show_hidden!")).toEqual({ type: "set", key: "showHidden", value: "toggle" })
    expect(parseCommand("set mouse_enabled!")).toEqual({ type: "set", key: "mouse", value: "toggle" })
    expect(parseCommand("set sort!")).toEqual({ type: "unsupported", line: "set sort!" })
  })

  test("set key=value maps A1 names", () => {
    expect(parseCommand("set sort=size")).toEqual({ type: "set", key: "sort", value: "size" })
    expect(parseCommand("set sort_reverse=False")).toEqual({ type: "set", key: "sortReverse", value: "false" })
    expect(parseCommand("set sort_directories_first=True")).toEqual({
      type: "set", key: "dirsFirst", value: "true",
    })
    expect(parseCommand("set sort_case_insensitive=false")).toEqual({
      type: "set", key: "ignoreCase", value: "false",
    })
    expect(parseCommand("set preview_files=0")).toEqual({ type: "set", key: "previewFiles", value: "0" })
    expect(parseCommand("set preview_directories=1")).toEqual({
      type: "set", key: "previewDirs", value: "1",
    })
    expect(parseCommand("set preview_images=False")).toEqual({ type: "set", key: "previewImages", value: "false" })
    expect(parseCommand("set mouse_enabled=false")).toEqual({ type: "set", key: "mouse", value: "false" })
    expect(parseCommand("set column_ratios=2,1")).toEqual({ type: "set", key: "columnRatios", value: "2,1" })
    expect(parseCommand("set hidden_filter=^Dot")).toEqual({ type: "set", key: "hiddenFilter", value: "^Dot" })
    expect(parseCommand("set wrap_scroll=True")).toEqual({ type: "unsupported", line: "set wrap_scroll=True" })
    expect(parseCommand("set")).toEqual({ type: "unsupported", line: "set" })
  })
})

describe("rule: search and filter", () => {
  test("search, search_next and filter", () => {
    expect(parseCommand("search foo")).toEqual({ type: "search", pattern: "foo" })
    expect(parseCommand("search_next")).toEqual({ type: "search-next", forward: true })
    expect(parseCommand("search_next forward=False")).toEqual({ type: "search-next", forward: false })
    expect(parseCommand("filter *.ts")).toEqual({ type: "filter", pattern: "*.ts" })
    expect(parseCommand("scout -prt *.ts")).toEqual({ type: "filter", pattern: "*.ts" })
    expect(parseCommand("scout *.ts")).toEqual({ type: "filter", pattern: "*.ts" })
    expect(parseCommand("scout -g *.ts")).toEqual({ type: "unsupported", line: "scout -g *.ts" })
  })
})

describe("rule: bookmarks and yank", () => {
  test("bookmarks and yank targets", () => {
    expect(parseCommand("enter_bookmark d")).toEqual({ type: "bookmark", op: "enter", key: "d" })
    expect(parseCommand("set_bookmark '")).toEqual({ type: "bookmark", op: "set", key: "'" })
    expect(parseCommand("unset_bookmark d")).toEqual({ type: "bookmark", op: "unset", key: "d" })
    expect(parseCommand("enter_bookmark")).toEqual({ type: "unsupported", line: "enter_bookmark" })
    expect(parseCommand("yank path")).toEqual({ type: "yank", what: "path" })
    expect(parseCommand("yank dir")).toEqual({ type: "yank", what: "dir" })
    expect(parseCommand("yank name")).toEqual({ type: "yank", what: "name" })
    expect(parseCommand("yank other")).toEqual({ type: "unsupported", line: "yank other" })
  })
})

describe("rule: reload, reset, quit", () => {
  test("reload, source, reset, abort and help", () => {
    expect(parseCommand("reload_cwd")).toEqual({ type: "reload" })
    expect(parseCommand("source ~/.config/ranger/rc.conf")).toEqual({ type: "reload-config" })
    expect(parseCommand("source")).toEqual({ type: "unsupported", line: "source" })
    expect(parseCommand("reset")).toEqual({ type: "reset" })
    expect(parseCommand("abort")).toEqual({ type: "abort" })
    expect(parseCommand("help")).toEqual({ type: "help" })
  })

  test("quit and its ! forms, quitall and exit", () => {
    expect(parseCommand("quit")).toEqual({ type: "quit", all: false })
    expect(parseCommand("quit!")).toEqual({ type: "quit", all: false })
    expect(parseCommand("quitall")).toEqual({ type: "quit", all: true })
    expect(parseCommand("quitall!")).toEqual({ type: "quit", all: true })
    expect(parseCommand("exit")).toEqual({ type: "quit", all: false })
    expect(parseCommand("exit!")).toEqual({ type: "quit", all: false })
  })
})

describe("rule: chain and unsupported", () => {
  test("chain joins supported parts", () => {
    expect(parseCommand("chain set sort=size; set sort_reverse=False")).toEqual({
      type: "chain",
      commands: [
        { type: "set", key: "sort", value: "size" },
        { type: "set", key: "sortReverse", value: "false" },
      ],
    })
    expect(parseCommand("chain move up=1; mark_files toggle=True")).toEqual({
      type: "chain",
      commands: [
        { type: "move", dx: 0, dy: -1, pages: false },
        { type: "mark", all: false, value: "toggle" },
      ],
    })
  })

  test("one unsupported part makes the whole line unsupported", () => {
    expect(parseCommand("chain move up=1; tag_toggle tag=x")).toEqual({
      type: "unsupported", line: "chain move up=1; tag_toggle tag=x",
    })
    expect(parseCommand("chain move up=1; ")).toEqual({ type: "unsupported", line: "chain move up=1; " })
  })

  test("anything else is unsupported", () => {
    expect(parseCommand("unknown_command foo")).toEqual({
      type: "unsupported", line: "unknown_command foo",
    })
    expect(parseCommand("tag_toggle tag=foo")).toEqual({
      type: "unsupported", line: "tag_toggle tag=foo",
    })
    expect(parseCommand("shell echo %rangerdir")).toEqual({
      type: "unsupported", line: "shell echo %rangerdir",
    })
    expect(parseCommand("")).toEqual({ type: "unsupported", line: "" })
  })
})

describe("expand", () => {
  const quoted = (path: string) => `'${path.replaceAll("'", "'\\''")}'`

  test("fills %f, %s, %p and %d with single-quoted absolute paths", () => {
    const dir = "/tmp/a b"
    const current = join(dir, "it's $(here).txt")
    const one = join(dir, "-rf")
    const two = join(dir, "two words")
    expect(expand("cat %f", { current, selected: [], dir })).toBe(`cat ${quoted(current)}`)
    expect(expand("cp %s %d", { current, selected: [one, two], dir })).toBe(
      `cp ${quoted(one)} ${quoted(two)} ${quoted(dir)}`,
    )
    expect(expand("%p", { current, selected: [one], dir })).toBe(quoted(one))
    expect(expand("%d", { current, selected: [], dir })).toBe(quoted(dir))
  })

  test("%% is a literal percent and unknown markers stay", () => {
    expect(expand("echo 100%% %z", { current: "/tmp/x", selected: [], dir: "/tmp" })).toBe("echo 100% %z")
  })

  test("a relative path becomes absolute from the directory", () => {
    expect(expand("%f", { current: "rel.txt", selected: [], dir: "/base" })).toBe(quoted("/base/rel.txt"))
  })

  test("%f without a current file throws No file selected", () => {
    expect(() => expand("cat %f", { selected: [], dir: "/tmp" })).toThrow("No file selected")
  })

  test("a line without markers is unchanged", () => {
    expect(expand("echo hi", { current: "/tmp/x", selected: [], dir: "/tmp" })).toBe("echo hi")
  })
})

describe("cli", () => {
  test("--help prints usage and exits 0", async () => {
    const { code, out } = await cli(["--help"])
    expect(code).toBe(0)
    expect(out).toContain("Usage: ranger-tui")
    expect(out).toContain("--selectfile")
    expect(out).toContain("--check-config")
  })

  test("--plain prints arranged names, newest first with directories first", async () => {
    const dir = scratch({ "alpha.txt": "a", "zeta.txt": "z", sub: null })
    stamp(dir, { "alpha.txt": 1000, "zeta.txt": 3000, sub: 2000 })
    const { code, out, err } = await cli([dir, "--plain", "--confdir", fixture])
    expect(err).toBe("")
    expect(code).toBe(0)
    expect(out.trim().split("\n")).toEqual(["sub", "zeta.txt", "alpha.txt"])
  })

  test("a file path opens its directory", async () => {
    const dir = scratch({ "alpha.txt": "a", "zeta.txt": "z" })
    stamp(dir, { "alpha.txt": 1000, "zeta.txt": 3000 })
    const { code, out } = await cli([join(dir, "alpha.txt"), "--plain", "--confdir", fixture])
    expect(code).toBe(0)
    expect(out.trim().split("\n")).toEqual(["zeta.txt", "alpha.txt"])
  })

  test("without a TTY it acts as --plain", async () => {
    const dir = scratch({ "one.txt": "1" })
    const { code, out } = await cli([dir, "--confdir", fixture])
    expect(code).toBe(0)
    expect(out.trim()).toBe("one.txt")
  })

  test("--json prints Entry[]", async () => {
    const dir = scratch({ "alpha.txt": "a", sub: null })
    const { code, out } = await cli([dir, "--json", "--confdir", fixture])
    expect(code).toBe(0)
    const entries = JSON.parse(out) as { name: string; path: string; isDir: boolean }[]
    expect(entries.map((entry) => entry.name)).toEqual(["sub", "alpha.txt"])
    expect(entries.every((entry) => entry.path.startsWith(dir))).toBe(true)
    expect(entries[0]!.isDir).toBe(true)
  })

  test("--check-config prints totals, unreachable keys and unsupported lines", async () => {
    const { code, out } = await cli(["--check-config", "--confdir", fixture])
    expect(code).toBe(0)
    expect(out).toContain("keys: 24")
    expect(out).toContain("unreachable: 1")
    expect(out).toContain("unsupported: 2")
    expect(out).toContain("eval")
  })

  test("--check-config honours --json", async () => {
    const { code, out } = await cli(["--check-config", "--json", "--confdir", fixture])
    expect(code).toBe(0)
    const report = JSON.parse(out) as {
      total: number; reachable: number; unreachable: string[]; unsupported: { key: string; line: string }[]
    }
    expect(report.total).toBe(24)
    expect(report.reachable).toBe(23)
    expect(report.unreachable).toEqual(["f"])
    expect(report.unsupported.length).toBe(2)
    expect(report.unsupported[0]!.line).toContain("eval")
  })

  test("a bad option exits 2 with one line on stderr", async () => {
    const { code, err, out } = await cli(["--nope"])
    expect(code).toBe(2)
    expect(out).toBe("")
    expect(err.trim().split("\n").length).toBe(1)
    expect(err).toContain("--nope")
  })

  test("a missing path exits 2 with one line on stderr", async () => {
    const base = mkdtempSync(join(tmpdir(), "ranger-tui-command-"))
    const missing = join(base, "does-not-exist")
    const { code, err, out } = await cli([missing, "--plain", "--confdir", fixture])
    expect(code).toBe(2)
    expect(out).toBe("")
    expect(err.trim().split("\n").length).toBe(1)
    expect(err).toContain(missing)
  })

  test("--plain and --json together is a bad option", async () => {
    const { code, err } = await cli(["--plain", "--json"])
    expect(code).toBe(2)
    expect(err.trim().split("\n").length).toBe(1)
  })

  test("--selectfile is accepted", async () => {
    const dir = scratch({ "alpha.txt": "a" })
    const { code } = await cli([dir, "--selectfile", join(dir, "alpha.txt"), "--plain", "--confdir", fixture])
    expect(code).toBe(0)
  })
})
