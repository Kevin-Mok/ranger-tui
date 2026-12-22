import type { Command, Entry, Settings, SortKey } from "./types.ts"

export interface Tab { cwd: string; history: string[]; at: number }
export interface State {
  tabs: Tab[]; tab: number; dirs: ReadonlyMap<string, Entry[]>; cursor: ReadonlyMap<string, string>
  marked: ReadonlySet<string>; buffer: { op: "copy" | "cut"; paths: string[] }
  filter: string; search: string; settings: Settings
}
export type Arrange = (entries: Entry[], settings: Settings, filter: string) => Entry[]

function parentOf(path: string): string {
  const trimmed = path.length > 1 && path.endsWith("/") ? path.slice(0, -1) : path
  const slash = trimmed.lastIndexOf("/")
  if (slash < 0) return "."
  return slash === 0 ? "/" : trimmed.slice(0, slash)
}

function sortedByName(paths: string[]): string[] {
  return [...paths].sort((a, b) => a.localeCompare(b))
}

function tabOf(s: State): Tab {
  return s.tabs[s.tab]!
}

function dirOf(s: State): string {
  return tabOf(s).cwd
}

function withCursor(s: State, dir: string, path: string): State {
  if (s.cursor.get(dir) === path) return s
  const cursor = new Map(s.cursor)
  cursor.set(dir, path)
  return { ...s, cursor }
}

function changeDir(s: State, path: string): State {
  const tab = tabOf(s)
  if (tab.cwd === path) return s
  const history = tab.history.slice(0, tab.at + 1)
  history.push(path)
  const tabs = s.tabs.slice()
  tabs[s.tab] = { cwd: path, history, at: history.length - 1 }
  return { ...s, tabs, filter: "" }
}

export function initial(cwd: string, settings: Settings, select?: string): State {
  const cursor = new Map<string, string>()
  if (select) cursor.set(parentOf(select), select)
  return {
    tabs: [{ cwd, history: [cwd], at: 0 }],
    tab: 0,
    dirs: new Map<string, Entry[]>(),
    cursor,
    marked: new Set<string>(),
    buffer: { op: "copy", paths: [] },
    filter: "",
    search: "",
    settings,
  }
}

function arrangedIn(s: State, dir: string, entries: Entry[], arrange: Arrange): Entry[] {
  return arrange([...entries], s.settings, dir === dirOf(s) ? s.filter : "")
}

export function visible(s: State, arrange: Arrange, dir?: string): Entry[] {
  const target = dir ?? dirOf(s)
  return arrangedIn(s, target, s.dirs.get(target) ?? [], arrange)
}

export function current(s: State, arrange: Arrange): Entry | undefined {
  const entries = visible(s, arrange)
  const first = entries[0]
  if (first === undefined) return undefined
  const path = s.cursor.get(dirOf(s))
  if (path === undefined) return first
  return entries.find((e) => e.path === path) ?? first
}

export function targets(s: State, arrange: Arrange): string[] {
  const dir = dirOf(s)
  const shown = new Set(visible(s, arrange).map((e) => e.path))
  const marked = [...s.marked].filter((p) => parentOf(p) === dir && shown.has(p))
  if (marked.length > 0) return sortedByName(marked)
  const entry = current(s, arrange)
  return entry ? [entry.path] : []
}

export function loaded(s: State, dir: string, entries: Entry[], arrange: Arrange): State {
  const before = arrangedIn(s, dir, s.dirs.get(dir) ?? [], arrange)
  const after = arrangedIn(s, dir, entries, arrange)
  const oldPath = s.cursor.get(dir)
  let path: string | undefined
  if (oldPath !== undefined && after.some((e) => e.path === oldPath)) {
    path = oldPath
  } else {
    const oldIndex = oldPath === undefined ? -1 : before.findIndex((e) => e.path === oldPath)
    if (oldIndex >= 0) path = after[Math.min(oldIndex, after.length - 1)]?.path
    else path = after[0]?.path
  }

  const dirs = new Map(s.dirs)
  dirs.set(dir, entries)

  const cursor = new Map(s.cursor)
  if (path === undefined) cursor.delete(dir)
  else cursor.set(dir, path)

  let marked: Set<string> | undefined
  const present = new Set(entries.map((e) => e.path))
  for (const p of s.marked) {
    if (parentOf(p) !== dir || present.has(p)) continue
    if (!marked) marked = new Set(s.marked)
    marked.delete(p)
  }

  return { ...s, dirs, cursor, marked: marked ?? s.marked }
}

export function select(s: State, path: string): State {
  return withCursor(s, parentOf(path), path)
}

function setSetting(settings: Settings, key: keyof Settings, value: string): Settings | undefined {
  if (!(key in settings)) return undefined
  const currentValue = settings[key]
  if (value === "toggle") {
    if (typeof currentValue !== "boolean") return undefined
    return { ...settings, [key]: !currentValue }
  }
  if (Array.isArray(currentValue)) {
    const parts = value.split(",").map((p) => Number(p.trim()))
    if (parts.some((n) => !Number.isFinite(n))) return undefined
    return { ...settings, [key]: parts }
  }
  if (currentValue instanceof RegExp) {
    try {
      return { ...settings, [key]: new RegExp(value) }
    } catch {
      return undefined
    }
  }
  if (typeof currentValue === "boolean") {
    return { ...settings, [key]: value === "true" || value === "1" }
  }
  if (typeof currentValue === "string") {
    if (key === "sort" && !isSortKey(value)) return undefined
    return { ...settings, [key]: value }
  }
  return undefined
}

function isSortKey(value: string): value is SortKey {
  return ["basename", "natural", "size", "mtime", "ctime", "atime", "extension"].includes(value)
}

function markAll(s: State, arrange: Arrange, next: boolean): State {
  const paths = visible(s, arrange).map((e) => e.path)
  const marked = new Set(s.marked)
  let changed = false
  for (const p of paths) {
    if (next && !marked.has(p)) { marked.add(p); changed = true }
    if (!next && marked.has(p)) { marked.delete(p); changed = true }
  }
  return changed ? { ...s, marked } : s
}

function toggleMarks(s: State, arrange: Arrange): State {
  const entry = current(s, arrange)
  if (entry === undefined) return s
  const path = entry.path
  const marked = new Set(s.marked)
  if (marked.has(path)) marked.delete(path)
  else marked.add(path)
  return { ...s, marked }
}

function seekMatch(s: State, entries: Entry[], start: number, forward: boolean): State | undefined {
  const pattern = s.search.toLowerCase()
  if (pattern === "") return undefined
  const positions: number[] = []
  for (let i = 0; i < entries.length; i++) {
    if (entries[i]!.name.toLowerCase().includes(pattern)) positions.push(i)
  }
  if (positions.length === 0) return undefined

  let index: number
  if (forward) {
    index = positions.find((p) => p >= start) ?? positions[0]!
  } else {
    const before = positions.filter((p) => p < start)
    index = before.length > 0 ? Math.max(...before) : Math.max(...positions)
  }
  return select(s, entries[index]!.path)
}

function cursorIndex(s: State, arrange: Arrange, entries: Entry[]): number {
  const entry = current(s, arrange)
  if (entry === undefined) return -1
  return entries.findIndex((e) => e.path === entry.path)
}

function moveCursor(s: State, c: Extract<Command, { type: "move" }>, arrange: Arrange, page: number, count: number): State {
  const dir = dirOf(s)
  const entries = visible(s, arrange)

  if (c.dx === -1) {
    const parent = parentOf(dir)
    if (parent === dir) return s
    return withCursor(changeDir(s, parent), parent, dir)
  }

  if (c.dx === 1) {
    const entry = current(s, arrange)
    if (!entry || !entry.isDir) return s
    return changeDir(s, entry.path)
  }

  if (entries.length === 0) return s
  const entry = current(s, arrange)
  if (entry === undefined) return s
  const index = Math.max(0, entries.findIndex((e) => e.path === entry.path))

  let next = index
  if (c.to !== undefined) {
    if (c.to === 0) next = 0
    else if (c.to === -1) next = entries.length - 1
    else if (c.to < 0) next = entries.length + c.to
    else if (count !== 1) next = count - 1
    else next = c.to - 1
  } else {
    let dy = c.dy * count
    if (c.pages) dy *= page
    next = index + Math.round(dy)
  }
  next = Math.max(0, Math.min(entries.length - 1, next))
  const nextPath = entries[next]!.path
  if (s.cursor.get(dir) === nextPath) return s
  return withCursor(s, dir, nextPath)
}

export function apply(s: State, c: Command, ctx: { arrange: Arrange; page: number; count?: number }): State {
  const count = ctx.count ?? 1
  switch (c.type) {
    case "move": {
      return moveCursor(s, c, ctx.arrange, ctx.page, count)
    }
    case "cd": {
      return changeDir(s, c.path)
    }
    case "history": {
      const tab = tabOf(s)
      const at = Math.max(0, Math.min(tab.history.length - 1, tab.at + c.by))
      if (at === tab.at) return s
      const path = tab.history[at]!
      const tabs = s.tabs.slice()
      tabs[s.tab] = { ...tab, cwd: path, at }
      return { ...s, tabs, filter: "" }
    }
    case "tab-new": {
      const cwd = c.path ?? dirOf(s)
      const tabs = [...s.tabs, { cwd, history: [cwd], at: 0 }]
      return { ...s, tabs, tab: tabs.length - 1, filter: "" }
    }
    case "tab-close": {
      if (s.tabs.length === 1) return s
      const tabs = s.tabs.filter((_, i) => i !== s.tab)
      const tab = Math.min(s.tab, tabs.length - 1)
      return { ...s, tabs, tab, filter: "" }
    }
    case "tab-move": {
      const len = s.tabs.length
      if (len < 2) return s
      const to = (((s.tab + c.by) % len) + len) % len
      if (to === s.tab) return s
      return { ...s, tab: to, filter: "" }
    }
    case "tab-open": {
      if (c.n < 1) return s
      if (c.n <= s.tabs.length) {
        if (c.n - 1 === s.tab) return s
        return { ...s, tab: c.n - 1, filter: "" }
      }
      const tabs = [...s.tabs, { cwd: dirOf(s), history: [dirOf(s)], at: 0 }]
      return { ...s, tabs, tab: tabs.length - 1, filter: "" }
    }
    case "mark": {
      if (c.all) {
        if (c.value === "toggle") {
          const all = visible(s, ctx.arrange)
          if (all.length === 0) return s
          const marked = new Set(s.marked)
          for (const e of all) {
            if (marked.has(e.path)) marked.delete(e.path)
            else marked.add(e.path)
          }
          return { ...s, marked }
        }
        return markAll(s, ctx.arrange, c.value)
      }
      let next = s
      if (c.value === "toggle") next = toggleMarks(s, ctx.arrange)
      else {
        const entry = current(s, ctx.arrange)
        if (entry === undefined) return s
        const path = entry.path
        const marked = new Set(s.marked)
        if (c.value) marked.add(path)
        else marked.delete(path)
        next = marked.size === s.marked.size ? s : { ...s, marked }
      }
      if (c.value === "toggle") {
        next = apply(next, { type: "move", dx: 0, dy: 1, pages: false }, ctx)
      }
      return next
    }
    case "buffer": {
      const paths = targets(s, ctx.arrange)
      const sameOp = s.buffer.op === c.op
      if (!sameOp) return { ...s, buffer: { op: c.op, paths } }
      if (c.mode === "set") return { ...s, buffer: { op: c.op, paths } }
      if (c.mode === "add") {
        const merged = new Set(s.buffer.paths)
        for (const p of paths) merged.add(p)
        return { ...s, buffer: { op: c.op, paths: sortedByName([...merged]) } }
      }
      if (c.mode === "remove") {
        const pathsToDrop = new Set(paths)
        return { ...s, buffer: { op: c.op, paths: s.buffer.paths.filter((p) => !pathsToDrop.has(p)) } }
      }
      const toggled = new Set(s.buffer.paths)
      for (const p of paths) {
        if (toggled.has(p)) toggled.delete(p)
        else toggled.add(p)
      }
      return { ...s, buffer: { op: c.op, paths: sortedByName([...toggled]) } }
    }
    case "uncut": {
      if (s.buffer.paths.length === 0) return s
      return { ...s, buffer: { op: s.buffer.op, paths: [] } }
    }
    case "set": {
      const settings = setSetting(s.settings, c.key, c.value)
      if (settings === undefined) return s
      return { ...s, settings }
    }
    case "search": {
      const entries = visible(s, ctx.arrange)
      const index = Math.max(0, cursorIndex(s, ctx.arrange, entries))
      const found = seekMatch({ ...s, search: c.pattern }, entries, index, true)
      if (found === undefined) return s.search === c.pattern ? s : { ...s, search: c.pattern }
      return found
    }
    case "search-next": {
      if (s.search === "") return s
      const entries = visible(s, ctx.arrange)
      const index = cursorIndex(s, ctx.arrange, entries)
      const found = seekMatch(s, entries, c.forward ? index + 1 : index, c.forward)
      return found ?? s
    }
    case "filter": {
      if (s.filter === c.pattern) return s
      return { ...s, filter: c.pattern }
    }
    case "chain": {
      let next = s
      for (const command of c.commands) next = apply(next, command, ctx)
      return next
    }
    default:
      return s
  }
}
