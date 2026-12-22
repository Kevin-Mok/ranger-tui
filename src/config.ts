import { existsSync, readFileSync } from "node:fs"
import { homedir } from "node:os"
import { join, resolve } from "node:path"
import type { KeyMapLike, KeyResult, LoadedConfig, Settings, SortKey } from "./types.ts"

export const DEFAULTS: Settings = {
  columnRatios: [1, 3, 4], showHidden: false, hiddenFilter: /^\./,
  sort: "natural", sortReverse: false, dirsFirst: true, ignoreCase: true,
  previewFiles: true, previewDirs: true, previewImages: true, mouse: true,
}

const SORTS: SortKey[] = ["basename", "natural", "size", "mtime", "ctime", "atime", "extension"]

const ALIASES: Record<string, string> = {
  bs: "<backspace>", backspace: "<backspace>", backspace2: "<backspace2>",
  cr: "<cr>", enter: "<cr>", return: "<cr>",
  space: "<space>", esc: "<esc>", escape: "<esc>",
  tab: "<tab>", "s-tab": "<s-tab>",
  delete: "<delete>", "s-delete": "<s-delete>", insert: "<insert>",
  up: "<up>", down: "<down>", left: "<left>", right: "<right>",
  home: "<home>", end: "<end>", pageup: "<pageup>", pagedown: "<pagedown>",
  lt: "<", gt: ">", any: "<any>",
}

function character(ch: string): string {
  switch (ch.codePointAt(0)) {
    case 8: return "<c-h>"
    case 9: return "<tab>"
    case 10: case 13: return "<cr>"
    case 27: return "<esc>"
    case 32: return "<space>"
    case 127: return "<backspace>"
    default: return ch
  }
}

function bracket(content: string): string[] {
  const lower = content.toLowerCase()
  if (Object.hasOwn(ALIASES, lower)) return [ALIASES[lower]]
  if (/^f\d+$/.test(lower)) return [`<${lower}>`]
  if (/^[ac]-/.test(lower)) return [`<${lower}>`]
  if (/^\d+$/.test(lower)) {
    const code = Number(lower)
    if (code <= 0x10ffff) return [character(String.fromCodePoint(code))]
  }
  return ["<", ...[...content].map(character), ">"]
}

export function tokenize(keys: string): string[] {
  const tokens: string[] = []
  let inBrackets = false
  let content = ""
  for (const ch of keys) {
    if (inBrackets) {
      if (ch === ">") {
        inBrackets = false
        tokens.push(...bracket(content))
      } else {
        content += ch
      }
    } else if (ch === "<") {
      inBrackets = true
      content = ""
    } else {
      tokens.push(character(ch))
    }
  }
  if (inBrackets) {
    tokens.push(character("<"))
    for (const ch of content) tokens.push(character(ch))
  }
  return tokens
}

const NAMED = new Set([
  "up", "down", "left", "right", "home", "end", "pageup", "pagedown",
  "delete", "insert", "tab", "space", "cr", "esc", "backspace", "backspace2", "s-delete",
])

export function keyToken(key: { name: string; sequence: string; ctrl: boolean; shift: boolean; meta: boolean }): string {
  const name = key.name.toLowerCase()
  if (name === "backspace") return key.sequence === "\b" ? "<c-h>" : "<backspace>"
  if (name === "return" || name === "enter" || name === "linefeed") return "<cr>"
  if (name === "escape" || name === "esc") return "<esc>"
  if (key.ctrl) return `<c-${name}>`
  if (key.meta) return `<a-${name}>`
  if (name === "tab" && key.shift) return "<s-tab>"
  if (name === "space") return "<space>"
  if (NAMED.has(name) || /^f\d+$/.test(name)) return `<${name}>`
  if ([...key.sequence].length === 1) return key.sequence
  return `<${name}>`
}

interface Node {
  line?: string
  kids: Map<string, Node>
}

function branch(): Node {
  return { kids: new Map() }
}

function leaf(line: string): Node {
  return { line, kids: new Map() }
}

function clone(node: Node): Node {
  const copy = branch()
  copy.line = node.line
  for (const [token, child] of node.kids) copy.kids.set(token, clone(child))
  return copy
}

export class KeyMap implements KeyMapLike {
  private root: Node = branch()
  private node: Node = this.root
  private raws = new Map<string, true>()
  private pending: string[] = []
  private typed = ""
  private wildcards: string[] = []
  private count = 0

  private insert(tokens: string[], node: Node): void {
    let pointer = this.root
    for (const token of tokens.slice(0, -1)) {
      let child = pointer.kids.get(token)
      if (!child || child.line !== undefined) {
        child = branch()
        pointer.kids.set(token, child)
      }
      pointer = child
    }
    pointer.kids.set(tokens[tokens.length - 1], node)
  }

  private lookup(tokens: string[]): Node | undefined {
    let pointer = this.root
    for (const token of tokens) {
      const child = pointer.kids.get(token)
      if (!child) return undefined
      pointer = child
    }
    return pointer
  }

  bind(keys: string, line: string): void {
    const tokens = tokenize(keys)
    if (tokens.length === 0) return
    this.raws.set(keys, true)
    this.insert(tokens, leaf(line))
  }

  copy(source: string, target: string): void {
    const sourceTokens = tokenize(source)
    if (sourceTokens.length === 0) return
    const node = this.lookup(sourceTokens)
    if (!node) return
    const targetTokens = tokenize(target)
    if (targetTokens.length === 0) return
    this.raws.set(target, true)
    this.insert(targetTokens, clone(node))
  }

  press(token: string): KeyResult {
    if (token === "<esc>") {
      this.reset()
      return { state: "none" }
    }
    if (this.pending.length === 0 && token.length === 1 && token >= "0" && token <= "9") {
      this.count = this.count * 10 + (token.codePointAt(0)! - 48)
      this.typed += token
      return { state: "pending", typed: this.typed }
    }
    let child = this.node.kids.get(token)
    let wildcard = false
    if (!child) {
      const any = this.node.kids.get("<any>")
      if (any) {
        child = any
        wildcard = true
      }
    }
    if (!child) {
      this.reset()
      return { state: "none" }
    }
    this.pending.push(token)
    this.typed += token
    this.node = child
    if (wildcard) this.wildcards.push(token)
    if (child.line !== undefined) {
      let line = child.line
      for (const typed of this.wildcards) line = line.replace("%any", typed)
      const count = this.count
      this.reset()
      return count > 0 ? { state: "match", line, count } : { state: "match", line }
    }
    return { state: "pending", typed: this.typed }
  }

  reset(): void {
    this.node = this.root
    this.pending = []
    this.typed = ""
    this.wildcards = []
    this.count = 0
  }

  list(): { key: string; line: string }[] {
    const out: { key: string; line: string }[] = []
    for (const key of this.raws.keys()) {
      const node = this.lookup(tokenize(key))
      if (node?.line !== undefined) out.push({ key, line: node.line })
    }
    return out
  }

  unreachable(): string[] {
    const out: string[] = []
    for (const key of this.raws.keys()) {
      const node = this.lookup(tokenize(key))
      if (node?.line === undefined) out.push(key)
    }
    return out.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
  }
}

function parseBool(value: string): boolean | undefined {
  const lower = value.trim().toLowerCase()
  if (lower === "true") return true
  if (lower === "false") return false
  return undefined
}

function applySet(settings: Settings, key: string, value: string): void {
  switch (key) {
    case "column_ratios": {
      const parts = value.split(",").map((part) => Number(part.trim()))
      if (parts.length > 0 && parts.every(Number.isFinite)) settings.columnRatios = parts
      break
    }
    case "show_hidden": {
      const bool = parseBool(value)
      if (bool !== undefined) settings.showHidden = bool
      break
    }
    case "hidden_filter":
      try {
        settings.hiddenFilter = new RegExp(value)
      } catch {}
      break
    case "sort":
      if ((SORTS as string[]).includes(value)) settings.sort = value as SortKey
      break
    case "sort_reverse": {
      const bool = parseBool(value)
      if (bool !== undefined) settings.sortReverse = bool
      break
    }
    case "sort_directories_first": {
      const bool = parseBool(value)
      if (bool !== undefined) settings.dirsFirst = bool
      break
    }
    case "sort_case_insensitive": {
      const bool = parseBool(value)
      if (bool !== undefined) settings.ignoreCase = bool
      break
    }
    case "preview_files": {
      const bool = parseBool(value)
      if (bool !== undefined) settings.previewFiles = bool
      break
    }
    case "preview_directories": {
      const bool = parseBool(value)
      if (bool !== undefined) settings.previewDirs = bool
      break
    }
    case "preview_images": {
      const bool = parseBool(value)
      if (bool !== undefined) settings.previewImages = bool
      break
    }
  }
}

const IGNORED = new Set([
  "cmap", "pmap", "tmap", "copycmap", "copypmap", "copytmap", "alias", "default_linemode",
])

function sourcePath(raw: string): string {
  let path = raw.trim()
  if (path.length >= 2) {
    const first = path[0]
    const last = path[path.length - 1]
    if ((first === "\"" && last === "\"") || (first === "'" && last === "'")) path = path.slice(1, -1)
  }
  if (path === "~") return homedir()
  if (path.startsWith("~/")) return join(homedir(), path.slice(2))
  return path
}

export async function loadConfig(confdir: string): Promise<LoadedConfig> {
  const path = join(confdir, "rc.conf")
  if (!existsSync(path)) {
    throw new Error(`No ranger config at ${path}. Create one with: ranger --copy-config=rc`)
  }
  const settings: Settings = {
    ...DEFAULTS,
    columnRatios: [...DEFAULTS.columnRatios],
  }
  const keys = new KeyMap()
  const unsupported: { key: string; line: string }[] = []

  const read = (file: string, depth: number): void => {
    if (depth > 5) return
    let text: string
    try {
      text = readFileSync(file, "utf8")
    } catch {
      return
    }
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim()
      if (line === "" || line.startsWith("#")) continue
      const command = line.match(/^\S+/)![0]
      if (command === "map") {
        const match = /^map\s+(\S+)\s+(.+)$/.exec(line)
        if (match) keys.bind(match[1], match[2].trim())
        else unsupported.push({ key: "", line })
      } else if (command === "copymap") {
        const match = /^copymap\s+(\S+)\s+(.+)$/.exec(line)
        if (match) {
          for (const target of match[2].trim().split(/\s+/)) keys.copy(match[1], target)
        } else {
          unsupported.push({ key: "", line })
        }
      } else if (command === "source") {
        const match = /^source\s+(.+)$/.exec(line)
        if (match) read(resolve(confdir, sourcePath(match[1])), depth + 1)
        else unsupported.push({ key: "", line })
      } else if (command === "set") {
        const match = /^set\s+(\S+)(?:\s+(.*))?$/.exec(line)
        if (match) applySet(settings, match[1], match[2]?.trim() ?? "")
        else unsupported.push({ key: "", line })
      } else if (!IGNORED.has(command)) {
        unsupported.push({ key: "", line })
      }
    }
  }

  read(path, 0)
  return { settings, keys, unsupported }
}
