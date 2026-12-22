import { isAbsolute, resolve } from "node:path"
import type { Command, Settings } from "./types.ts"

const SETTING_NAMES: Record<string, keyof Settings> = {
  column_ratios: "columnRatios",
  show_hidden: "showHidden",
  hidden_filter: "hiddenFilter",
  sort: "sort",
  sort_reverse: "sortReverse",
  sort_directories_first: "dirsFirst",
  sort_case_insensitive: "ignoreCase",
  preview_files: "previewFiles",
  preview_directories: "previewDirs",
  preview_images: "previewImages",
  mouse_enabled: "mouse",
}

const BOOLEAN_SETTINGS = new Set<keyof Settings>([
  "showHidden", "sortReverse", "dirsFirst", "ignoreCase",
  "previewFiles", "previewDirs", "previewImages", "mouse",
])

const BUFFER_MODES = new Set(["set", "add", "remove", "toggle"])

function unsupported(line: string): Command {
  return { type: "unsupported", line }
}

function fields(text: string): string[] {
  const trimmed = text.trim()
  return trimmed === "" ? [] : trimmed.split(/\s+/)
}

function unquote(text: string): string {
  const trimmed = text.trim()
  if (trimmed.length >= 2) {
    const first = trimmed[0]
    const last = trimmed[trimmed.length - 1]
    if ((first === "'" && last === "'") || (first === '"' && last === '"')) {
      return trimmed.slice(1, -1)
    }
  }
  return trimmed
}

function bool(text: string): boolean | undefined {
  const lower = text.trim().toLowerCase()
  if (lower === "true") return true
  if (lower === "false") return false
  return undefined
}

function integer(text: string): number | undefined {
  const trimmed = text.trim()
  if (!/^[-+]?\d+$/.test(trimmed)) return undefined
  return Number(trimmed)
}

function noArguments(rest: string, line: string): Command | undefined {
  return rest.trim() === "" ? undefined : unsupported(line)
}

interface Option {
  name: string
  value: string
}

function option(word: string): Option | undefined {
  const match = /^([a-z_]+)=(.*)$/.exec(word)
  return match ? { name: match[1]!, value: match[2]! } : undefined
}

function decodeConsole(text: string): string {
  let out = ""
  for (let at = 0; at < text.length; at++) {
    if (text[at] !== "%") {
      out += text[at]
      continue
    }
    if (text[at + 1] === "%") {
      out += "%"
      at += 1
    } else if (text.startsWith("space", at + 1)) {
      out += " "
      at += 5
    } else {
      out += "%"
    }
  }
  return out
}

function parseMove(rest: string, line: string): Command {
  const words = fields(rest)
  if (words.length === 0) return unsupported(line)
  let up = 0
  let down = 0
  let left = 0
  let right = 0
  let to: number | undefined
  let pages = false
  for (const word of words) {
    const parsed = option(word)
    if (!parsed) return unsupported(line)
    const { name, value } = parsed
    if (name === "up" || name === "down" || name === "left" || name === "right") {
      const amount = Number(value)
      if (!Number.isFinite(amount)) return unsupported(line)
      if (name === "up") up = amount
      else if (name === "down") down = amount
      else if (name === "left") left = amount
      else right = amount
    } else if (name === "to") {
      const row = integer(value)
      if (row === undefined) return unsupported(line)
      to = row
    } else if (name === "pages") {
      const flag = bool(value)
      if (flag === undefined) return unsupported(line)
      pages = flag
    } else {
      return unsupported(line)
    }
  }
  if (up !== 0 && down !== 0) return unsupported(line)
  if (left !== 0 && right !== 0) return unsupported(line)
  const dx = right !== 0 ? 1 : left !== 0 ? -1 : 0
  const dy = down - up
  const command: Command = { type: "move", dx, dy, pages }
  if (to !== undefined) command.to = to
  return command
}

function parseCd(rest: string, line: string): Command {
  let body = rest.trim()
  let resolveLinks = false
  if (body === "-r") return unsupported(line)
  if (body.startsWith("-r ") || body.startsWith("-r\t")) {
    resolveLinks = true
    body = body.slice(3).trim()
  }
  if (body === "") return unsupported(line)
  if (body.startsWith("-")) return unsupported(line)
  return { type: "cd", path: unquote(body), resolve: resolveLinks }
}

function parseMark(rest: string, line: string): Command {
  let all = false
  let toggle = false
  let val: boolean | undefined
  for (const word of fields(rest)) {
    const parsed = option(word)
    if (!parsed) return unsupported(line)
    const flag = bool(parsed.value)
    if (flag === undefined) return unsupported(line)
    if (parsed.name === "all") all = flag
    else if (parsed.name === "toggle") toggle = flag
    else if (parsed.name === "val") val = flag
    else return unsupported(line)
  }
  if (toggle && val !== undefined) return unsupported(line)
  const value = toggle ? "toggle" : val ?? "toggle"
  return { type: "mark", all, value }
}

function parseBuffer(op: "copy" | "cut", rest: string, line: string): Command {
  let mode = "set"
  for (const word of fields(rest)) {
    const parsed = option(word)
    if (!parsed || parsed.name !== "mode" || !BUFFER_MODES.has(parsed.value)) return unsupported(line)
    mode = parsed.value
  }
  return { type: "buffer", op, mode: mode as "set" | "add" | "remove" | "toggle" }
}

function parsePaste(rest: string, line: string): Command {
  let overwrite = false
  for (const word of fields(rest)) {
    const parsed = option(word)
    if (!parsed || parsed.name !== "overwrite") return unsupported(line)
    const flag = bool(parsed.value)
    if (flag === undefined) return unsupported(line)
    overwrite = flag
  }
  return { type: "paste", overwrite }
}

function parseShell(rest: string, line: string): Command {
  let body = rest.trim()
  if (body === "") return unsupported(line)
  let flags = ""
  const first = fields(body)[0]!
  if (first.startsWith("-")) {
    if (!/^-[fpsw]+$/.test(first)) return unsupported(line)
    flags = first.slice(1)
    body = body.slice(first.length).trim()
    if (body === "") return unsupported(line)
  }
  return { type: "shell", line: body, flags }
}

function parseOpenWith(rest: string, line: string): Command {
  const words = fields(rest)
  if (words.length === 0 || words.length > 2) return unsupported(line)
  const app = unquote(words[0]!)
  let flags = ""
  if (words.length === 2) {
    if (!/^-?[fpsw]+$/.test(words[1]!)) return unsupported(line)
    flags = words[1]!.replace("-", "")
  }
  return { type: "open-with", app, flags }
}

function parseSet(rest: string, line: string): Command {
  let body = rest.trim()
  if (body === "") return unsupported(line)
  if (body.endsWith("!") && !body.includes("=")) {
    const key = SETTING_NAMES[body.slice(0, -1).trim()]
    if (!key || !BOOLEAN_SETTINGS.has(key)) return unsupported(line)
    return { type: "set", key, value: "toggle" }
  }
  const at = body.indexOf("=")
  if (at <= 0) return unsupported(line)
  const name = body.slice(0, at).trim()
  let value = body.slice(at + 1).trim()
  if (value === "") return unsupported(line)
  const key = SETTING_NAMES[name]
  if (!key) return unsupported(line)
  if (BOOLEAN_SETTINGS.has(key)) value = value.toLowerCase()
  return { type: "set", key, value }
}

function parseSearchNext(rest: string, line: string): Command {
  let forward = true
  for (const word of fields(rest)) {
    const parsed = option(word)
    if (!parsed || parsed.name !== "forward") return unsupported(line)
    const flag = bool(parsed.value)
    if (flag === undefined) return unsupported(line)
    forward = flag
  }
  return { type: "search-next", forward }
}

function parseScout(rest: string, line: string): Command {
  let body = rest.trim()
  if (body === "") return unsupported(line)
  if (body.startsWith("-")) {
    const first = fields(body)[0]!
    if (!/^-[prt]+$/.test(first)) return unsupported(line)
    body = body.slice(first.length).trim()
  }
  if (body === "") return unsupported(line)
  return { type: "filter", pattern: body }
}

function parseChain(rest: string, line: string): Command {
  if (rest.trim() === "") return unsupported(line)
  const parts = rest.split(";")
  const commands: Command[] = []
  for (const part of parts) {
    const text = part.trim()
    if (text === "") return unsupported(line)
    const command = parseCommand(text)
    if (command.type === "unsupported") return unsupported(line)
    commands.push(command)
  }
  return { type: "chain", commands }
}

export function parseCommand(line: string): Command {
  if (line.includes("%rangerdir")) return unsupported(line)
  const trimmed = line.trim()
  if (trimmed === "") return unsupported(line)
  const split = trimmed.search(/\s/)
  const name = split < 0 ? trimmed : trimmed.slice(0, split)
  const rest = split < 0 ? "" : trimmed.slice(split).trim()

  switch (name) {
    case "move":
      return parseMove(rest, line)
    case "cd":
      return parseCd(rest, line)
    case "tab_new":
      return rest === ""
        ? { type: "tab-new" }
        : { type: "tab-new", path: unquote(rest) }
    case "tab_close":
      return noArguments(rest, line) ?? { type: "tab-close" }
    case "tab_move": {
      const by = integer(rest)
      return by === undefined ? unsupported(line) : { type: "tab-move", by }
    }
    case "tab_open": {
      const n = integer(rest)
      return n === undefined ? unsupported(line) : { type: "tab-open", n }
    }
    case "history_go": {
      const by = integer(rest)
      return by === undefined ? unsupported(line) : { type: "history", by }
    }
    case "mark_files":
      return parseMark(rest, line)
    case "copy":
      return parseBuffer("copy", rest, line)
    case "cut":
      return parseBuffer("cut", rest, line)
    case "uncut":
      return noArguments(rest, line) ?? { type: "uncut" }
    case "paste":
      return parsePaste(rest, line)
    case "delete":
      return noArguments(rest, line) ?? { type: "delete" }
    case "console": {
      const body = rest.trim()
      if (body === "delete") return { type: "delete" }
      return { type: "console", text: decodeConsole(body) }
    }
    case "rename":
      return rest === "" ? unsupported(line) : { type: "rename", to: unquote(rest) }
    case "rename_append":
      return noArguments(rest, line) ?? { type: "rename-prompt", at: "stem" }
    case "eval": {
      const open = rest.includes("open_console('rename '") || rest.includes('open_console("rename ')
      if (!open) return unsupported(line)
      // cw: ranger opens an empty rename here, without the current name.
      if (/open_console\((["'])rename \1\)/.test(rest)) return { type: "console", text: "rename " }
      return { type: "rename-prompt", at: rest.includes("position=7") ? "start" : "end" }
    }
    case "touch":
      return rest === "" ? unsupported(line) : { type: "touch", name: unquote(rest) }
    case "mkdir":
      return rest === "" ? unsupported(line) : { type: "mkdir", name: unquote(rest) }
    case "edit":
      return noArguments(rest, line) ?? { type: "edit" }
    case "fzf_select":
      return noArguments(rest, line) ?? { type: "fzf" }
    case "shell":
      return parseShell(rest, line)
    case "open_with":
      return parseOpenWith(rest, line)
    case "set":
      return parseSet(rest, line)
    case "search":
      return rest === "" ? unsupported(line) : { type: "search", pattern: rest }
    case "search_next":
      return parseSearchNext(rest, line)
    case "filter":
      return { type: "filter", pattern: rest }
    case "scout":
      return parseScout(rest, line)
    case "enter_bookmark":
      return rest === ""
        ? unsupported(line)
        : { type: "bookmark", op: "enter", key: unquote(rest) }
    case "set_bookmark":
      return rest === ""
        ? unsupported(line)
        : { type: "bookmark", op: "set", key: unquote(rest) }
    case "unset_bookmark":
      return rest === ""
        ? unsupported(line)
        : { type: "bookmark", op: "unset", key: unquote(rest) }
    case "yank": {
      const what = rest.trim()
      if (what !== "path" && what !== "dir" && what !== "name") return unsupported(line)
      return { type: "yank", what }
    }
    case "reload_cwd":
      return noArguments(rest, line) ?? { type: "reload" }
    case "source":
      return rest === "" ? unsupported(line) : { type: "reload-config" }
    case "reset":
      return noArguments(rest, line) ?? { type: "reset" }
    case "change_mode":
      return rest === "normal" ? { type: "abort" } : unsupported(line)
    case "abort":
      return noArguments(rest, line) ?? { type: "abort" }
    case "help":
      return noArguments(rest, line) ?? { type: "help" }
    case "quit":
    case "quit!":
    case "exit":
    case "exit!":
      return noArguments(rest, line) ?? { type: "quit", all: false }
    case "quitall":
    case "quitall!":
      return noArguments(rest, line) ?? { type: "quit", all: true }
    case "chain":
      return parseChain(rest, line)
    default:
      return unsupported(line)
  }
}

function absolute(path: string, dir: string): string {
  return isAbsolute(path) ? path : resolve(dir, path)
}

function quote(path: string): string {
  return "'" + path.replaceAll("'", "'\\''") + "'"
}

export function expand(
  text: string,
  ctx: { current?: string; selected: string[]; dir: string },
): string {
  let out = ""
  for (let at = 0; at < text.length; at++) {
    const character = text[at]!
    if (character !== "%") {
      out += character
      continue
    }
    const marker = text[at + 1]
    if (marker === "%") {
      out += "%"
      at += 1
    } else if (marker === "f") {
      if (!ctx.current) throw new Error("No file selected")
      out += quote(absolute(ctx.current, ctx.dir))
      at += 1
    } else if (marker === "s" || marker === "p") {
      out += ctx.selected.map((path) => quote(absolute(path, ctx.dir))).join(" ")
      at += 1
    } else if (marker === "d") {
      out += quote(resolve(ctx.dir))
      at += 1
    } else {
      out += "%"
    }
  }
  return out
}
