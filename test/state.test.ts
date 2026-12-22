import { describe, expect, test } from "bun:test"
import {
  apply,
  current,
  initial,
  loaded,
  select,
  targets,
  visible,
  type Arrange,
  type State,
} from "../src/state.ts"
import type { Command, Entry, Settings } from "../src/types.ts"

const CWD = "/d"
const identity: Arrange = (entries) => entries

// Hides dotfiles, applies the live filter and sorts by name.
const hideFilterSort: Arrange = (entries, settings, filter) => {
  const shown = entries.filter((e) => settings.showHidden || !settings.hiddenFilter.test(e.name))
  const filtered =
    filter === ""
      ? shown
      : shown.filter((e) => e.name.toLowerCase().includes(filter.toLowerCase()))
  return filtered.slice().sort((a, b) => a.name.localeCompare(b.name))
}

function mkSettings(over: Partial<Settings> = {}): Settings {
  return {
    columnRatios: [1, 2, 3],
    showHidden: false,
    hiddenFilter: /^\./,
    sort: "basename",
    sortReverse: false,
    dirsFirst: true,
    ignoreCase: true,
    previewFiles: true,
    previewDirs: true,
    previewImages: true,
    mouse: true,
    ...over,
  }
}

function mkEntry(name: string, over: Partial<Entry> = {}): Entry {
  const path = over.path ?? `${CWD}/${name}`
  return {
    name,
    path,
    isDir: false,
    isLink: false,
    broken: false,
    size: 0,
    mode: 0o644,
    mtimeMs: 0,
    ctimeMs: 0,
    atimeMs: 0,
    ...over,
  }
}

function names(s: State): string[] {
  return visible(s, identity).map((e) => e.name)
}

function cursorOf(s: State, dir = s.tabs[s.tab]!.cwd): string | undefined {
  return s.cursor.get(dir)
}

function ctxFor(arrange: Arrange, over: { count?: number; page?: number } = {}) {
  return { arrange, page: over.page ?? 10, count: over.count }
}

function ctx(over: { count?: number; page?: number } = {}) {
  return ctxFor(identity, over)
}

function run(s: State, command: Command, over: { count?: number; page?: number } = {}): State {
  return apply(s, command, ctx(over))
}

function base(extra: Entry[] = [], settings = mkSettings()): State {
  return loaded(initial(CWD, settings), CWD, [
    mkEntry("a"),
    mkEntry("b"),
    mkEntry("c"),
    ...extra,
  ], identity)
}

describe("rule 1: cursor follows a path per directory", () => {
  test("loaded selects the first entry and keeps the cursor by path", () => {
    const s = loaded(initial(CWD, mkSettings()), CWD, [mkEntry("a"), mkEntry("b")], identity)
    expect(cursorOf(s)).toBe(`${CWD}/a`)
    expect(current(s, identity)?.name).toBe("a")

    const moved = run(s, { type: "move", dx: 0, dy: 1, pages: false })
    expect(cursorOf(moved)).toBe(`${CWD}/b`)
    expect(current(moved, identity)?.name).toBe("b")

    const reloaded = loaded(moved, CWD, [mkEntry("x"), mkEntry("a"), mkEntry("b")], identity)
    expect(cursorOf(reloaded)).toBe(`${CWD}/b`)
  })

  test("a vanished path falls back to its old index, or the last entry", () => {
    let s = base()
    s = select(s, `${CWD}/b`)
    s = loaded(s, CWD, [mkEntry("a"), mkEntry("c")], identity)
    expect(cursorOf(s)).toBe(`${CWD}/c`)

    s = select(s, `${CWD}/a`)
    s = loaded(s, CWD, [mkEntry("c")], identity)
    expect(cursorOf(s)).toBe(`${CWD}/c`)

    s = loaded(s, CWD, [], identity)
    expect(cursorOf(s)).toBeUndefined()
    expect(current(s, identity)).toBeUndefined()
  })

  test("loaded keeps per-directory cursors apart", () => {
    let s = base()
    s = select(s, `${CWD}/c`)
    s = loaded(s, "/other", [mkEntry("z", { path: "/other/z" })], identity)
    expect(cursorOf(s)).toBe(`${CWD}/c`)
    expect(cursorOf(s, "/other")).toBe("/other/z")
  })
})

describe("fix: cursor comes from the arranged visible list", () => {
  test("unsorted entries with hidden files select the first visible entry", () => {
    const s = loaded(
      initial(CWD, mkSettings()),
      CWD,
      [mkEntry("c"), mkEntry(".h"), mkEntry("a"), mkEntry("b")],
      hideFilterSort,
    )
    expect(visible(s, hideFilterSort).map((e) => e.name)).toEqual(["a", "b", "c"])
    expect(cursorOf(s)).toBe(`${CWD}/a`)
    expect(current(s, hideFilterSort)?.name).toBe("a")
  })

  test("keeps the old path while it stays visible", () => {
    let s = loaded(
      initial(CWD, mkSettings()),
      CWD,
      [mkEntry("c"), mkEntry("a"), mkEntry("b")],
      hideFilterSort,
    )
    s = select(s, `${CWD}/b`)
    s = loaded(s, CWD, [mkEntry("b"), mkEntry("d"), mkEntry("a")], hideFilterSort)
    expect(cursorOf(s)).toBe(`${CWD}/b`)
    expect(current(s, hideFilterSort)?.name).toBe("b")
  })

  test("falls back to the old visible index, clamped, then the first visible", () => {
    let s = loaded(
      initial(CWD, mkSettings()),
      CWD,
      [mkEntry("c"), mkEntry("a"), mkEntry("b")],
      hideFilterSort,
    )
    // b was visible at index 1 of [a, b, c]; it vanishes and c takes that slot.
    s = select(s, `${CWD}/b`)
    s = loaded(s, CWD, [mkEntry("c"), mkEntry("a")], hideFilterSort)
    expect(cursorOf(s)).toBe(`${CWD}/c`)

    // A hidden raw cursor is not visible, so the first visible entry wins.
    s = loaded(initial(CWD, mkSettings()), CWD, [mkEntry("b"), mkEntry(".h"), mkEntry("a")], hideFilterSort)
    s = select(s, `${CWD}/.h`)
    s = loaded(s, CWD, [mkEntry(".h"), mkEntry("c")], hideFilterSort)
    expect(cursorOf(s)).toBe(`${CWD}/c`)
  })

  test("changing the filter re-picks the cursor from the filtered list", () => {
    let s = loaded(
      initial(CWD, mkSettings()),
      CWD,
      [mkEntry("c"), mkEntry("b"), mkEntry("a")],
      hideFilterSort,
    )
    s = run(s, { type: "filter", pattern: "B" })
    s = loaded(s, CWD, [mkEntry("d"), mkEntry("a"), mkEntry("b")], hideFilterSort)
    expect(cursorOf(s)).toBe(`${CWD}/b`)
  })
})

describe("fix: current and every action start from current()", () => {
  test("current returns the first visible entry when the cursor is missing", () => {
    const s = loaded(
      initial(CWD, mkSettings()),
      CWD,
      [mkEntry("b"), mkEntry("a")],
      hideFilterSort,
    )
    const missing: State = { ...s, cursor: new Map<string, string>() }
    expect(current(missing, hideFilterSort)?.name).toBe("a")
  })

  test("current returns the first visible entry when the cursor is hidden", () => {
    let s = loaded(
      initial(CWD, mkSettings()),
      CWD,
      [mkEntry("b"), mkEntry(".h"), mkEntry("a")],
      hideFilterSort,
    )
    s = select(s, `${CWD}/.h`)
    expect(cursorOf(s)).toBe(`${CWD}/.h`)
    expect(current(s, hideFilterSort)?.name).toBe("a")
  })

  test("mark, buffer, move and search-next start from current, not the raw cursor", () => {
    let s = loaded(
      initial(CWD, mkSettings()),
      CWD,
      [mkEntry("a1"), mkEntry(".h"), mkEntry("a2"), mkEntry("b1")],
      hideFilterSort,
    )
    s = select(s, `${CWD}/.h`)

    const marked = apply(s, { type: "mark", all: false, value: "toggle" }, ctxFor(hideFilterSort))
    expect([...marked.marked]).toEqual([`${CWD}/a1`])
    expect(cursorOf(marked)).toBe(`${CWD}/a2`)

    const copied = apply(s, { type: "buffer", op: "copy", mode: "set" }, ctxFor(hideFilterSort))
    expect(copied.buffer.paths).toEqual([`${CWD}/a1`])

    const searched = apply(s, { type: "search", pattern: "a" }, ctxFor(hideFilterSort))
    expect(cursorOf(searched)).toBe(`${CWD}/a1`)

    // forward search-next must move past the current row, not restart at the first match
    const next = apply(searched, { type: "search-next", forward: true }, ctxFor(hideFilterSort))
    expect(cursorOf(next)).toBe(`${CWD}/a2`)
  })

  test("an invisible file is never targeted", () => {
    let s = loaded(
      initial(CWD, mkSettings()),
      CWD,
      [mkEntry("a"), mkEntry(".h"), mkEntry("b")],
      hideFilterSort,
    )
    s = select(s, `${CWD}/.h`)
    const markedHidden = apply(s, { type: "mark", all: false, value: true }, ctx())
    expect([...markedHidden.marked]).toEqual([`${CWD}/.h`])
    expect(targets(markedHidden, hideFilterSort)).toEqual([`${CWD}/a`])

    const cut = apply(markedHidden, { type: "buffer", op: "cut", mode: "set" }, ctxFor(hideFilterSort))
    expect(cut.buffer.paths).toEqual([`${CWD}/a`])
  })
})

describe("fix: targets only counts visible marks", () => {
  test("marked entries are filtered to the visible entries of the current directory", () => {
    let s = loaded(
      initial(CWD, mkSettings()),
      CWD,
      [mkEntry("b"), mkEntry(".h"), mkEntry("a")],
      hideFilterSort,
    )
    s = select(s, `${CWD}/.h`)
    s = apply(s, { type: "mark", all: false, value: true }, ctx())
    expect(targets(s, hideFilterSort)).toEqual([`${CWD}/a`])

    s = apply(s, { type: "mark", all: true, value: true }, ctxFor(hideFilterSort))
    expect(targets(s, hideFilterSort)).toEqual([`${CWD}/a`, `${CWD}/b`])

    s = run(s, { type: "filter", pattern: "b" })
    expect(targets(s, hideFilterSort)).toEqual([`${CWD}/b`])
  })

  test("targets falls back to current when no mark is visible", () => {
    const s = loaded(
      initial(CWD, mkSettings()),
      CWD,
      [mkEntry("a"), mkEntry(".h"), mkEntry("b")],
      hideFilterSort,
    )
    const hiddenMark: State = { ...s, marked: new Set([`${CWD}/.h`]) }
    expect(targets(hiddenMark, hideFilterSort)).toEqual([`${CWD}/a`])
  })
})

describe("fix: search-next backward picks the nearest match", () => {
  test("nearest match before the cursor, wrapping to the last match", () => {
    let s = loaded(
      initial(CWD, mkSettings()),
      CWD,
      [mkEntry("a1"), mkEntry("b1"), mkEntry("a2"), mkEntry("b2"), mkEntry("a3")],
      identity,
    )
    s = run(s, { type: "search", pattern: "a" })
    expect(cursorOf(s)).toBe(`${CWD}/a1`)

    s = select(s, `${CWD}/b2`)
    s = run(s, { type: "search-next", forward: false })
    expect(cursorOf(s)).toBe(`${CWD}/a2`)

    s = select(s, `${CWD}/a1`)
    s = run(s, { type: "search-next", forward: false })
    expect(cursorOf(s)).toBe(`${CWD}/a3`)
  })
})

describe("rule 2: move", () => {
  test("clamps at both ends without wrapping", () => {
    const s = base()
    const first = run(s, { type: "move", dx: 0, dy: -1, pages: false })
    expect(cursorOf(first)).toBe(`${CWD}/a`)

    const last = run(s, { type: "move", dx: 0, dy: 1, pages: false }, { count: 9 })
    expect(cursorOf(last)).toBe(`${CWD}/c`)
    expect(current(last, identity)?.name).toBe("c")

    expect(run(last, { type: "move", dx: 0, dy: 1, pages: false })).toBe(last)
  })

  test("dy is multiplied by count, and by page when pages is true", () => {
    const s = base()
    const three = run(s, { type: "move", dx: 0, dy: 1, pages: false }, { count: 2 })
    expect(cursorOf(three)).toBe(`${CWD}/c`)
    expect(names(three)).toEqual(["a", "b", "c"])

    const pageStep = run(s, { type: "move", dx: 0, dy: 1, pages: true }, { page: 2 })
    expect(cursorOf(pageStep)).toBe(`${CWD}/c`)

    const half = run(s, { type: "move", dx: 0, dy: 0.5, pages: true }, { page: 2 })
    expect(cursorOf(half)).toBe(`${CWD}/b`)
  })

  test("to 0 is first, to -1 is last, and count makes to a 1-based row", () => {
    let s = base()
    s = select(s, `${CWD}/b`)
    expect(cursorOf(run(s, { type: "move", dx: 0, dy: 0, to: 0, pages: false }))).toBe(`${CWD}/a`)
    expect(cursorOf(run(s, { type: "move", dx: 0, dy: 0, to: -1, pages: false }))).toBe(`${CWD}/c`)
    expect(cursorOf(run(s, { type: "move", dx: 0, dy: 0, to: 9, pages: false }))).toBe(`${CWD}/c`)
    expect(
      cursorOf(run(s, { type: "move", dx: 0, dy: 0, to: 1, pages: false }, { count: 2 })),
    ).toBe(`${CWD}/b`)
  })

  test("dx -1 goes to the parent and selects the directory just left", () => {
    const settings = mkSettings()
    let s = initial("/d/e", settings)
    s = loaded(s, "/d", [mkEntry("e", { path: "/d/e", isDir: true })], identity)
    s = loaded(s, "/d/e", [mkEntry("x", { path: "/d/e/x" })], identity)
    s = run(s, { type: "filter", pattern: "zz" })
    const parent = run(s, { type: "move", dx: -1, dy: 0, pages: false })
    expect(parent.tabs[parent.tab]!.cwd).toBe("/d")
    expect(cursorOf(parent, "/d")).toBe("/d/e")
    expect(parent.filter).toBe("")
    expect(parent.tabs[parent.tab]!.at).toBe(1)
    expect(parent.tabs[parent.tab]!.history[0]).toBe("/d/e")
  })

  test("dx 1 enters a directory, and on a file returns the same object", () => {
    let s = base([mkEntry("dir", { path: `${CWD}/dir`, isDir: true })])
    s = loaded(s, `${CWD}/dir`, [mkEntry("inside", { path: `${CWD}/dir/inside` })], identity)
    s = select(s, `${CWD}/dir`)
    const entered = run(s, { type: "move", dx: 1, dy: 0, pages: false })
    expect(entered.tabs[entered.tab]!.cwd).toBe(`${CWD}/dir`)
    expect(cursorOf(entered, `${CWD}/dir`)).toBe(`${CWD}/dir/inside`)
    expect(entered).not.toBe(s)

    const fileState = select(base(), `${CWD}/b`)
    expect(run(fileState, { type: "move", dx: 1, dy: 0, pages: false })).toBe(fileState)
  })
})

describe("rule 3: cd and history", () => {
  test("cd pushes history, drops forward entries and clears filter", () => {
    let s = base()
    s = select(s, `${CWD}/a`)
    s = apply(s, { type: "buffer", op: "copy", mode: "set" }, ctx())
    s = run(s, { type: "filter", pattern: "a" })
    expect(s.buffer.paths).toEqual([`${CWD}/a`])
    expect(s.marked.size).toBe(0)

    s = run(s, { type: "cd", path: "/d/e", resolve: false })
    expect(s.tabs[s.tab]!.cwd).toBe("/d/e")
    expect(s.filter).toBe("")
    expect(s.buffer.paths).toEqual([`${CWD}/a`])

    s = run(s, { type: "cd", path: "/d/e/f", resolve: false })
    expect(s.tabs[s.tab]!.history).toEqual([CWD, "/d/e", "/d/e/f"])
    expect(s.tabs[s.tab]!.at).toBe(2)

    const back = run(s, { type: "history", by: -1 })
    expect(back.tabs[back.tab]!.cwd).toBe("/d/e")
    expect(back.tabs[back.tab]!.at).toBe(1)
    expect(back.filter).toBe("")

    const forward = run(back, { type: "history", by: 1 })
    expect(forward.tabs[forward.tab]!.cwd).toBe("/d/e/f")

    // a new cd after going back drops the forward entry
    const truncated = run(back, { type: "cd", path: "/z", resolve: false })
    expect(truncated.tabs[truncated.tab]!.history).toEqual([CWD, "/d/e", "/z"])
    expect(truncated.tabs[truncated.tab]!.at).toBe(2)
  })
})

describe("rule 4: tabs", () => {
  test("closing the last tab returns the same state object", () => {
    const s = base()
    expect(run(s, { type: "tab-close" })).toBe(s)
  })

  test("tab-new appends and selects the new tab", () => {
    let s = base()
    s = run(s, { type: "tab-new" })
    expect(s.tabs.length).toBe(2)
    expect(s.tab).toBe(1)
    expect(s.tabs[1]!.cwd).toBe(CWD)
    s = run(s, { type: "tab-new", path: "/x" })
    expect(s.tabs.length).toBe(3)
    expect(s.tabs[2]!.cwd).toBe("/x")
    s = run(s, { type: "tab-close" })
    expect(s.tabs.length).toBe(2)
    expect(s.tab).toBe(1)
    s = run(s, { type: "tab-close" })
    expect(s.tabs.length).toBe(1)
    expect(s.tab).toBe(0)
    expect(s.tabs[0]!.cwd).toBe(CWD)
  })

  test("tab-open switches, or appends at the current directory past the end", () => {
    let s = base()
    s = run(s, { type: "tab-new", path: "/x" })
    s = run(s, { type: "tab-open", n: 1 })
    expect(s.tab).toBe(0)
    expect(s.tabs[0]!.cwd).toBe(CWD)
    s = run(s, { type: "tab-open", n: 9 })
    expect(s.tabs.length).toBe(3)
    expect(s.tab).toBe(2)
    expect(s.tabs[2]!.cwd).toBe(CWD)
  })

  test("tab-move switches the active tab by N with wrapping and keeps tab order", () => {
    let s = base()
    s = run(s, { type: "tab-new", path: "/x" })
    s = run(s, { type: "tab-new", path: "/y" })
    const one = run(s, { type: "tab-move", by: 1 })
    expect(one.tab).toBe(0)
    expect(one.tabs.map((t) => t.cwd)).toEqual([CWD, "/x", "/y"])
    const wrapped = run(one, { type: "tab-move", by: -1 })
    expect(wrapped.tab).toBe(2)
    expect(wrapped.tabs.map((t) => t.cwd)).toEqual([CWD, "/x", "/y"])
    expect(run(wrapped, { type: "tab-move", by: 0 })).toBe(wrapped)
  })

  test("tab-move and tab-close clear the filter when the active tab changes", () => {
    let s = base()
    s = run(s, { type: "tab-new", path: "/x" })
    s = run(s, { type: "filter", pattern: "b" })
    expect(s.filter).toBe("b")
    const moved = run(s, { type: "tab-move", by: 1 })
    expect(moved.tab).toBe(0)
    expect(moved.filter).toBe("")

    const filtered = run(run(base(), { type: "tab-new", path: "/x" }), { type: "filter", pattern: "b" })
    const closed = run(filtered, { type: "tab-close" })
    expect(closed.filter).toBe("")
  })

  test("tab-open with n < 1 returns the same state object", () => {
    const s = base()
    expect(run(s, { type: "tab-open", n: 0 })).toBe(s)
    expect(run(s, { type: "tab-open", n: -3 })).toBe(s)
  })
})

describe("rule 5: marks", () => {
  test("mark toggle on one row also moves down", () => {
    const s = base()
    const marked = run(s, { type: "mark", all: false, value: "toggle" })
    expect([...marked.marked]).toEqual([`${CWD}/a`])
    expect(cursorOf(marked)).toBe(`${CWD}/b`)
    const unmarked = run(marked, { type: "mark", all: false, value: "toggle" })
    expect([...unmarked.marked]).toEqual([`${CWD}/a`, `${CWD}/b`])
    expect(cursorOf(unmarked)).toBe(`${CWD}/c`)
  })

  test("mark all marks every visible entry", () => {
    const s = base()
    const marked = run(s, { type: "mark", all: true, value: true })
    expect(marked.marked).toEqual(new Set([`${CWD}/a`, `${CWD}/b`, `${CWD}/c`]))
    const cleared = run(marked, { type: "mark", all: true, value: false })
    expect(cleared.marked.size).toBe(0)
    const explicit = run(s, { type: "mark", all: false, value: true })
    expect([...explicit.marked]).toEqual([`${CWD}/a`])
    expect(cursorOf(explicit)).toBe(`${CWD}/a`)
  })

  test("mark all toggle inverts each visible entry on its own", () => {
    const s = run(base(), { type: "mark", all: false, value: true })
    expect([...s.marked]).toEqual([`${CWD}/a`])

    const inverted = run(s, { type: "mark", all: true, value: "toggle" })
    expect([...inverted.marked].sort()).toEqual([`${CWD}/b`, `${CWD}/c`])

    const every = run(inverted, { type: "mark", all: true, value: "toggle" })
    expect([...every.marked].sort()).toEqual([`${CWD}/a`])
  })

  test("loaded drops marks for files that no longer exist in that directory", () => {
    let s = base()
    s = run(s, { type: "mark", all: true, value: true })
    s = loaded(s, CWD, [mkEntry("a"), mkEntry("c")], identity)
    expect([...s.marked]).toEqual([`${CWD}/a`, `${CWD}/c`])
  })
})

describe("rule 6: buffer", () => {
  test("buffer uses targets, and set replaces", () => {
    let s = base()
    s = apply(s, { type: "buffer", op: "copy", mode: "set" }, ctx())
    expect(s.buffer.paths).toEqual([`${CWD}/a`])

    s = select(s, `${CWD}/b`)
    s = apply(s, { type: "buffer", op: "copy", mode: "set" }, ctx())
    expect(s.buffer.paths).toEqual([`${CWD}/b`])
  })

  test("marked paths win over the current entry", () => {
    let s = base()
    s = select(s, `${CWD}/c`)
    s = run(s, { type: "mark", all: false, value: true })
    expect(targets(s, identity)).toEqual([`${CWD}/c`])
    expect(targets(base(), identity)).toEqual([`${CWD}/a`])
    expect(targets(loaded(initial(CWD, mkSettings()), CWD, [], identity), identity)).toEqual([])
  })

  test("add, remove, toggle and op changes", () => {
    let s = select(base(), `${CWD}/a`)
    s = apply(s, { type: "buffer", op: "copy", mode: "add" }, ctx())
    expect(s.buffer).toEqual({ op: "copy", paths: [`${CWD}/a`] })

    s = run(s, { type: "move", dx: 0, dy: 1, pages: false })
    s = apply(s, { type: "buffer", op: "copy", mode: "add" }, ctx())
    expect(s.buffer.paths).toEqual([`${CWD}/a`, `${CWD}/b`])

    s = apply(s, { type: "buffer", op: "cut", mode: "add" }, ctx())
    expect(s.buffer).toEqual({ op: "cut", paths: [`${CWD}/b`] })

    s = apply(s, { type: "buffer", op: "cut", mode: "remove" }, ctx())
    expect(s.buffer).toEqual({ op: "cut", paths: [] })

    s = run(s, { type: "move", dx: 0, dy: 1, pages: false })
    s = apply(s, { type: "buffer", op: "cut", mode: "toggle" }, ctx())
    expect(s.buffer).toEqual({ op: "cut", paths: [`${CWD}/c`] })
    s = apply(s, { type: "buffer", op: "cut", mode: "toggle" }, ctx())
    expect(s.buffer).toEqual({ op: "cut", paths: [] })

    s = run(s, { type: "uncut" })
    expect(s.buffer).toEqual({ op: "cut", paths: [] })
  })
})

describe("rule 7: search", () => {
  test("search is a case-insensitive substring selecting at or after the cursor, wrapping", () => {
    const s = loaded(initial(CWD, mkSettings()), CWD, [
      mkEntry("a1"),
      mkEntry("b1"),
      mkEntry("a2"),
      mkEntry("b2"),
    ], identity)
    const fromTop = run(s, { type: "search", pattern: "A" })
    expect(cursorOf(fromTop)).toBe(`${CWD}/a1`)
    expect(fromTop.search).toBe("A")

    let atA2 = select(fromTop, `${CWD}/a2`)
    atA2 = run(atA2, { type: "search", pattern: "a" })
    expect(cursorOf(atA2)).toBe(`${CWD}/a2`)
    atA2 = run(atA2, { type: "move", dx: 0, dy: 1, pages: false })
    const wrapped = run(atA2, { type: "search", pattern: "a" })
    expect(cursorOf(wrapped)).toBe(`${CWD}/a1`)

    const noMatch = run(s, { type: "search", pattern: "zzz" })
    expect(cursorOf(noMatch)).toBe(`${CWD}/a1`)
  })

  test("search-next goes to the next or previous match, wrapping", () => {
    let s = loaded(initial(CWD, mkSettings()), CWD, [
      mkEntry("a1"),
      mkEntry("b1"),
      mkEntry("a2"),
      mkEntry("b2"),
    ], identity)
    s = run(s, { type: "search", pattern: "a" })
    expect(cursorOf(s)).toBe(`${CWD}/a1`)
    s = run(s, { type: "search-next", forward: true })
    expect(cursorOf(s)).toBe(`${CWD}/a2`)
    s = run(s, { type: "search-next", forward: true })
    expect(cursorOf(s)).toBe(`${CWD}/a1`)
    s = run(s, { type: "search-next", forward: false })
    expect(cursorOf(s)).toBe(`${CWD}/a2`)
    s = run(s, { type: "search-next", forward: false })
    expect(cursorOf(s)).toBe(`${CWD}/a1`)
  })
})

describe("rule 8: set and untouched commands", () => {
  test("set toggle flips a boolean", () => {
    const s = base()
    const off = run(s, { type: "set", key: "previewFiles", value: "toggle" })
    expect(off.settings.previewFiles).toBe(false)
    expect(run(off, { type: "set", key: "previewFiles", value: "toggle" }).settings.previewFiles).toBe(true)
    expect(run(s, { type: "set", key: "dashboard", value: "toggle" } as unknown as Command)).toBe(s)
  })

  test("set assigns the value's type", () => {
    const sorted = run(base(), { type: "set", key: "sort", value: "size" })
    expect(sorted.settings.sort).toBe("size")
    const plain = run(base(), { type: "set", key: "showHidden", value: "true" })
    expect(plain.settings.showHidden).toBe(true)
    const ratios = run(base(), { type: "set", key: "columnRatios", value: "2,3,5" })
    expect(ratios.settings.columnRatios).toEqual([2, 3, 5])
    const regex = run(base(), { type: "set", key: "hiddenFilter", value: "^b" })
    expect(regex.settings.hiddenFilter.source).toBe("^b")
    const invalid = run(base(), { type: "set", key: "hiddenFilter", value: "[" })
    expect(invalid.settings.hiddenFilter.source).toBe("^\\.")
  })

  test("commands not named in the card keep the same state object", () => {
    const s = base()
    for (const command of [
      { type: "reload" },
      { type: "reload-config" },
      { type: "reset" },
      { type: "abort" },
      { type: "help" },
      { type: "paste", overwrite: false },
      { type: "delete" },
      { type: "console", text: "cd /x" },
      { type: "rename", to: "x" },
      { type: "touch", name: "x" },
      { type: "mkdir", name: "x" },
      { type: "shell", line: "true", flags: "" },
      { type: "open-with", app: "rifle", flags: "" },
      { type: "edit" },
      { type: "fzf" },
      { type: "yank", what: "path" },
      { type: "bookmark", op: "enter", key: "x" },
      { type: "quit", all: false },
      { type: "rename-prompt", at: "stem" },
      { type: "unsupported", line: "foo" },
    ] as Command[]) {
      expect(run(s, command)).toBe(s)
    }
  })

  test("filter narrows visible entries of the current directory only", () => {
    const filtering: Arrange = (entries, _settings, filter) =>
      filter === "" ? entries : entries.filter((e) => e.name.toLowerCase().includes(filter.toLowerCase()))
    let s = base()
    s = run(s, { type: "filter", pattern: "B" })
    expect(visible(s, filtering).map((e) => e.name)).toEqual(["b"])
    expect(s.filter).toBe("B")
    s = loaded(s, "/other", [mkEntry("a", { path: "/other/a" })], identity)
    expect(visible(s, filtering, "/other").map((e) => e.name)).toEqual(["a"])
  })

  test("chain applies commands in order", () => {
    const s = base()
    const chained = run(s, {
      type: "chain",
      commands: [
        { type: "move", dx: 0, dy: 1, pages: false },
        { type: "filter", pattern: "c" },
      ],
    })
    expect(cursorOf(chained)).toBe(`${CWD}/b`)
    expect(chained.filter).toBe("c")
    expect(run(initial(CWD, mkSettings()), { type: "chain", commands: [] })).toBeTruthy()
  })
})
