import { describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { DEFAULTS, KeyMap, keyToken, loadConfig, tokenize } from "../src/config.ts"

const fixture = join(import.meta.dir, "fixtures/confdir")

function confdir(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "ranger-tui-config-"))
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true })
    writeFileSync(join(dir, name), content)
  }
  return dir
}

function keysWith(bindings: [string, string][]): KeyMap {
  const keys = new KeyMap()
  for (const [key, line] of bindings) keys.bind(key, line)
  return keys
}

const event = (name: string, sequence: string, mods: Partial<{ ctrl: boolean; shift: boolean; meta: boolean }> = {}) => ({
  name, sequence, ctrl: mods.ctrl ?? false, shift: mods.shift ?? false, meta: mods.meta ?? false,
})

describe("loadConfig", () => {
  test("reads the fixture settings, bindings and unsupported lines", async () => {
    const { settings, keys, unsupported } = await loadConfig(fixture)
    expect(settings.columnRatios).toEqual([1, 3, 4])
    expect(settings.hiddenFilter.source).toBe("^\\.|\\.(?:pyc|bak)$")
    expect(settings.showHidden).toBe(false)
    expect(settings.sort).toBe("mtime")
    expect(settings.sortReverse).toBe(false)
    expect(settings.dirsFirst).toBe(true)
    expect(settings.ignoreCase).toBe(true)
    expect(settings.previewFiles).toBe(true)
    expect(settings.previewDirs).toBe(true)
    expect(settings.previewImages).toBe(true)
    expect(settings.mouse).toBe(true)
    expect(unsupported).toEqual([{ key: "", line: expect.stringContaining("eval") }])
    expect(keys.press("q")).toEqual({ state: "match", line: "quit" })
    expect(keys.press("<up>")).toEqual({ state: "match", line: "move up=1" })
    expect(keys.press("k")).toEqual({ state: "match", line: "move up=1" })
    expect(keys.press("g")).toEqual({ state: "pending", typed: "g" })
    expect(keys.press("g")).toEqual({ state: "match", line: "move to=0" })
    expect(keys.press("f")).toEqual({ state: "pending", typed: "f" })
    expect(keys.press("d")).toEqual({ state: "pending", typed: "fd" })
    expect(keys.press("l")).toEqual({ state: "match", line: "cd ~/Downloads" })
    expect(keys.press("\"")).toEqual({ state: "pending", typed: "\"" })
    expect(keys.press("x")).toEqual({ state: "match", line: "tag_toggle tag=x" })
  })

  test("throws when rc.conf is missing", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ranger-tui-config-"))
    expect(loadConfig(dir)).rejects.toThrow(
      `No ranger config at ${join(dir, "rc.conf")}. Create one with: ranger --copy-config=rc`,
    )
  })

  test("maps every supported set key and keeps mouse on", async () => {
    const dir = confdir({
      "rc.conf": [
        "set column_ratios 2,1",
        "set show_hidden true",
        "set hidden_filter ^x",
        "set sort size",
        "set sort_reverse true",
        "set sort_directories_first false",
        "set sort_case_insensitive false",
        "set preview_files false",
        "set preview_directories false",
        "set preview_images false",
        "set mouse_enabled false",
        "set wrap_scroll true",
        "",
      ].join("\n"),
    })
    const { settings } = await loadConfig(dir)
    expect(settings.columnRatios).toEqual([2, 1])
    expect(settings.showHidden).toBe(true)
    expect(settings.hiddenFilter.source).toBe("^x")
    expect(settings.sort).toBe("size")
    expect(settings.sortReverse).toBe(true)
    expect(settings.dirsFirst).toBe(false)
    expect(settings.ignoreCase).toBe(false)
    expect(settings.previewFiles).toBe(false)
    expect(settings.previewDirs).toBe(false)
    expect(settings.previewImages).toBe(false)
    expect(settings.mouse).toBe(true)
  })

  test("keeps defaults for an invalid regex, sort name and column ratios", async () => {
    const dir = confdir({
      "rc.conf": [
        "set hidden_filter [",
        "set sort nonsense",
        "set column_ratios a,b",
        "",
      ].join("\n"),
    })
    const { settings } = await loadConfig(dir)
    expect(settings).toEqual(DEFAULTS)
  })

  test("ignores cmap, pmap, tmap, copy mappings, alias and default_linemode", async () => {
    const dir = confdir({
      "rc.conf": [
        "# a comment",
        "",
        "cmap <ESC> eval fm.ui.console.close()",
        "pmap <ESC> eval fm.ui.console.close()",
        "tmap <ESC> eval fm.ui.console.close()",
        "copycmap q zz",
        "copypmap q zz",
        "copytmap q zz",
        "alias q quit",
        "default_linemode devicons",
        "set viewmode miller",
        "",
      ].join("\n"),
    })
    const { keys, unsupported } = await loadConfig(dir)
    expect(unsupported).toEqual([])
    expect(keys.list()).toEqual([])
    expect(keys.unreachable()).toEqual([])
  })

  test("resolves a relative source from confdir, in order", async () => {
    const dir = confdir({
      "rc.conf": ["map qq quit", "source nested/extra.conf", ""].join("\n"),
      "nested/extra.conf": ["map q quit", ""].join("\n"),
    })
    const { keys } = await loadConfig(dir)
    expect(keys.press("q")).toEqual({ state: "match", line: "quit" })
    expect(keys.press("q")).toEqual({ state: "match", line: "quit" })
    expect(keys.unreachable()).toEqual(["qq"])
  })

  test("stops sourcing after the depth limit of five", async () => {
    const files: Record<string, string> = { "rc.conf": "source s1.conf\n" }
    for (let n = 1; n <= 5; n++) files[`s${n}.conf`] = `source s${n + 1}.conf\n`
    files["s6.conf"] = "map q quit\n"
    const { keys } = await loadConfig(confdir(files))
    expect(keys.press("q")).toEqual({ state: "none" })
  })

  test("collects unsupported lines with an empty key", async () => {
    const dir = confdir({
      "rc.conf": ["eval print('x')", "default_linemode devicons", "nonsense here", ""].join("\n"),
    })
    const { unsupported } = await loadConfig(dir)
    expect(unsupported).toEqual([
      { key: "", line: "eval print('x')" },
      { key: "", line: "nonsense here" },
    ])
  })
})

describe("tokenize", () => {
  test("keeps printable characters as themselves", () => {
    expect(tokenize("ggG")).toEqual(["g", "g", "G"])
    expect(tokenize("lol<CR>")).toEqual(["l", "o", "l", "<cr>"])
  })

  test("lower-cases the listed special keys", () => {
    expect(tokenize("<Space>")).toEqual(["<space>"])
    expect(tokenize(" ")).toEqual(["<space>"])
    expect(tokenize("<TAB>")).toEqual(["<tab>"])
    expect(tokenize("<S-TAB>")).toEqual(["<s-tab>"])
    expect(tokenize("<BACKSPACE>")).toEqual(["<backspace>"])
    expect(tokenize("<DELETE>")).toEqual(["<delete>"])
    expect(tokenize("<INSERT>")).toEqual(["<insert>"])
    expect(tokenize("<UP>")).toEqual(["<up>"])
    expect(tokenize("<DOWN>")).toEqual(["<down>"])
    expect(tokenize("<LEFT>")).toEqual(["<left>"])
    expect(tokenize("<RIGHT>")).toEqual(["<right>"])
    expect(tokenize("<HOME>")).toEqual(["<home>"])
    expect(tokenize("<END>")).toEqual(["<end>"])
    expect(tokenize("<PAGEUP>")).toEqual(["<pageup>"])
    expect(tokenize("<PAGEDOWN>")).toEqual(["<pagedown>"])
    expect(tokenize("<F12>")).toEqual(["<f12>"])
    expect(tokenize("<C-h>")).toEqual(["<c-h>"])
    expect(tokenize("<A-x>")).toEqual(["<a-x>"])
    expect(tokenize("<A-Left>")).toEqual(["<a-left>"])
    expect(tokenize("<ESC>")).toEqual(["<esc>"])
  })

  test("keeps <any> as a token and passes it through quoted prefixes", () => {
    expect(tokenize("<any>")).toEqual(["<any>"])
    expect(tokenize("\"<any>")).toEqual(["\"", "<any>"])
    expect(tokenize("'<any>")).toEqual(["'", "<any>"])
  })

  test("turns an unknown special name back into literal characters", () => {
    expect(tokenize("<nope>")).toEqual(["<", "n", "o", "p", "e", ">"])
    expect(tokenize("<Nope>")).toEqual(["<", "N", "o", "p", "e", ">"])
    expect(tokenize("<lt>")).toEqual(["<"])
    expect(tokenize("<gt>")).toEqual([">"])
  })
})

describe("keyToken", () => {
  test("treats backspace and enter aliases", () => {
    expect(keyToken(event("backspace", "\b"))).toBe("<c-h>")
    expect(keyToken(event("backspace", "\x7f"))).toBe("<backspace>")
    expect(keyToken(event("return", "\r"))).toBe("<cr>")
    expect(keyToken(event("enter", "\r"))).toBe("<cr>")
    expect(keyToken(event("escape", "\x1b"))).toBe("<esc>")
    expect(keyToken(event("space", " "))).toBe("<space>")
    expect(keyToken(event("tab", "\t", { shift: true }))).toBe("<s-tab>")
  })

  test("uses the modifier names, then the one-character sequence", () => {
    expect(keyToken(event("h", "h", { ctrl: true }))).toBe("<c-h>")
    expect(keyToken(event("x", "x", { meta: true }))).toBe("<a-x>")
    expect(keyToken(event("g", "G", { shift: true }))).toBe("G")
    expect(keyToken(event("a", "a"))).toBe("a")
  })

  test("names multi-character special sequences", () => {
    expect(keyToken(event("up", "\x1b[A"))).toBe("<up>")
    expect(keyToken(event("pageup", "\x1b[5~"))).toBe("<pageup>")
    expect(keyToken(event("delete", "\x1b[3~"))).toBe("<delete>")
    expect(keyToken(event("f1", "\x1bOP"))).toBe("<f1>")
  })
})

describe("KeyMap trie", () => {
  test("a binding through an existing command replaces it with a branch", () => {
    const keys = keysWith([["a", "one"], ["ab", "two"]])
    expect(keys.press("a")).toEqual({ state: "pending", typed: "a" })
    expect(keys.press("b")).toEqual({ state: "match", line: "two" })
    expect(keys.unreachable()).toEqual(["a"])
  })

  test("binding a command onto a branch replaces the whole branch", () => {
    const keys = keysWith([["ab", "two"], ["a", "one"]])
    expect(keys.press("a")).toEqual({ state: "match", line: "one" })
    expect(keys.press("b")).toEqual({ state: "none" })
    expect(keys.unreachable()).toEqual(["ab"])
  })

  test("copy deep-copies the source node", () => {
    const keys = keysWith([["xy", "one"]])
    keys.copy("x", "z")
    keys.bind("xy", "two")
    expect(keys.press("z")).toEqual({ state: "pending", typed: "z" })
    expect(keys.press("y")).toEqual({ state: "match", line: "one" })
    expect(keys.press("x")).toEqual({ state: "pending", typed: "x" })
    expect(keys.press("y")).toEqual({ state: "match", line: "two" })
  })

  test("copy does nothing when the source is missing", () => {
    const keys = new KeyMap()
    keys.copy("qq", "zz")
    expect(keys.press("z")).toEqual({ state: "none" })
    expect(keys.list()).toEqual([])
  })

  test("list returns reachable raw keys once", () => {
    const keys = keysWith([["b", "two"], ["a", "one"], ["ab", "three"]])
    expect(keys.unreachable()).toEqual(["a"])
    expect(keys.list()).toEqual([{ key: "b", line: "two" }, { key: "ab", line: "three" }])
    keys.copy("b", "c")
    expect(keys.list()).toEqual([
      { key: "b", line: "two" }, { key: "ab", line: "three" }, { key: "c", line: "two" },
    ])
    keys.bind("c", "last")
    expect(keys.list()).toEqual([
      { key: "b", line: "two" }, { key: "ab", line: "three" }, { key: "c", line: "last" },
    ])
  })

  test("unreachable is sorted by code point", () => {
    const keys = keysWith([["z", "z"], ["a", "a"]])
    keys.bind("zz", "too")
    keys.bind("aa", "too")
    expect(keys.unreachable()).toEqual(["a", "z"])
  })
})

describe("press", () => {
  test("leading digits build a count", () => {
    const keys = keysWith([["gg", "move to=0"]])
    expect(keys.press("2")).toEqual({ state: "pending", typed: "2" })
    expect(keys.press("g")).toEqual({ state: "pending", typed: "2g" })
    expect(keys.press("g")).toEqual({ state: "match", line: "move to=0", count: 2 })
  })

  test("digits are literal tokens when a binding is in progress", () => {
    const keys = keysWith([["g5", "five"]])
    expect(keys.press("g")).toEqual({ state: "pending", typed: "g" })
    expect(keys.press("5")).toEqual({ state: "match", line: "five" })
  })

  test("escape resets a pending binding", () => {
    const keys = keysWith([["gg", "move to=0"], ["q", "quit"]])
    keys.press("3")
    expect(keys.press("g")).toEqual({ state: "pending", typed: "3g" })
    expect(keys.press("<esc>")).toEqual({ state: "none" })
    expect(keys.press("q")).toEqual({ state: "match", line: "quit" })
  })

  test("a match and a miss both reset the state", () => {
    const keys = keysWith([["ab", "one"]])
    keys.press("a")
    expect(keys.press("z")).toEqual({ state: "none" })
    expect(keys.press("a")).toEqual({ state: "pending", typed: "a" })
    expect(keys.press("b")).toEqual({ state: "match", line: "one" })
  })

  test("<any> fills %any, yields to an exact branch, and never matches <esc>", () => {
    const keys = keysWith([["<any>", "tag=%any"], ["x", "exact"], ["g", "gg"]])
    expect(keys.press("<esc>")).toEqual({ state: "none" })
    expect(keys.press("q")).toEqual({ state: "match", line: "tag=q" })
    expect(keys.press("x")).toEqual({ state: "match", line: "exact" })
    expect(keys.press("g")).toEqual({ state: "match", line: "gg" })
  })

  test("repeated wildcards fill each %any in order", () => {
    const keys = keysWith([["<any><any>", "pair=%any/%any"]])
    expect(keys.press("a")).toEqual({ state: "pending", typed: "a" })
    expect(keys.press("b")).toEqual({ state: "match", line: "pair=a/b" })
    expect(keys.press("<esc>")).toEqual({ state: "none" })
  })

  test("reset clears a count and a pending binding", () => {
    const keys = keysWith([["gg", "move to=0"]])
    keys.press("2")
    keys.press("g")
    keys.reset()
    expect(keys.press("g")).toEqual({ state: "pending", typed: "g" })
    expect(keys.press("g")).toEqual({ state: "match", line: "move to=0" })
  })
})
