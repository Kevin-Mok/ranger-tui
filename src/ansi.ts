import type { Color, Span } from "./types.ts"

interface Style {
  fg?: Color
  bg?: Color
  bold?: boolean
  dim?: boolean
  italic?: boolean
  underline?: boolean
}

/** CSI final bytes end the sequence: 0x40-0x7e. */
function isCsiFinal(ch: string): boolean {
  const code = ch.charCodeAt(0)
  return code >= 0x40 && code <= 0x7e
}

function isControl(ch: string): boolean {
  const code = ch.charCodeAt(0)
  return code < 0x20 || (code >= 0x7f && code <= 0x9f)
}

function spanOf(text: string, style: Style): Span {
  const span: Span = { text }
  if (style.fg !== undefined) span.fg = style.fg
  if (style.bg !== undefined) span.bg = style.bg
  if (style.bold) span.bold = true
  if (style.dim) span.dim = true
  if (style.italic) span.italic = true
  if (style.underline) span.underline = true
  return span
}

function colorParam(value: string): Color | undefined {
  if (value === "") return undefined
  const n = Number(value)
  return Number.isInteger(n) && n >= 0 && n <= 255 ? n : undefined
}

function applySgr(style: Style, params: string): Style {
  const codes = params.split(";")
  const next: Style = { ...style }
  for (let i = 0; i < codes.length; i++) {
    const raw = codes[i]
    const code = raw === "" ? 0 : Number(raw)
    if (!Number.isFinite(code)) continue
    switch (code) {
      case 0:
        for (const key of Object.keys(next) as (keyof Style)[]) delete next[key]
        break
      case 1:
        next.bold = true
        break
      case 2:
        next.dim = true
        break
      case 3:
        next.italic = true
        break
      case 4:
        next.underline = true
        break
      case 22:
        delete next.bold
        delete next.dim
        break
      case 23:
        delete next.italic
        break
      case 24:
        delete next.underline
        break
      case 39:
        delete next.fg
        break
      case 49:
        delete next.bg
        break
      case 38:
      case 48: {
        const key: "fg" | "bg" = code === 38 ? "fg" : "bg"
        const mode = Number(codes[i + 1])
        if (mode === 5) {
          const color = colorParam(codes[i + 2] ?? "")
          if (color !== undefined) next[key] = color
          i += 2
        } else if (mode === 2) {
          const r = Number(codes[i + 2])
          const g = Number(codes[i + 3])
          const b = Number(codes[i + 4])
          const valid = [r, g, b].every((v) => Number.isInteger(v) && v >= 0 && v <= 255)
          if (valid) next[key] = [r, g, b]
          i += 4
        } else {
          i += 1
        }
        break
      }
      default:
        if (code >= 30 && code <= 37) next.fg = code - 30
        else if (code >= 40 && code <= 47) next.bg = code - 40
        else if (code >= 90 && code <= 97) next.fg = code - 90 + 8
        break
    }
  }
  return next
}

/**
 * Turns terminal output into styled lines.
 *
 * Keeps SGR styling, drops every other escape sequence and control character,
 * expands each tab to four spaces. A trailing newline does not add a blank
 * final line.
 */
export function parseAnsi(text: string): Span[][] {
  const lines: Span[][] = [[]]
  let style: Style = {}
  let buffer = ""
  let endedWithNewline = false

  const flush = () => {
    if (buffer.length === 0) return
    lines[lines.length - 1].push(spanOf(buffer, style))
    buffer = ""
  }

  let i = 0
  while (i < text.length) {
    const ch = text[i]

    if (ch === "\x1b") {
      const next = text[i + 1]
      if (next === undefined) {
        i += 1
        continue
      }
      if (next === "[") {
        let j = i + 2
        while (j < text.length && !isCsiFinal(text[j])) j++
        if (j >= text.length) {
          i = text.length
          continue
        }
        if (text[j] === "m") {
          flush()
          style = applySgr(style, text.slice(i + 2, j))
        }
        i = j + 1
        continue
      }
      if (next === "]") {
        // OSC, terminated by BEL or ST.
        let j = i + 2
        while (j < text.length) {
          if (text[j] === "\x07") {
            j += 1
            break
          }
          if (text[j] === "\x1b" && text[j + 1] === "\\") {
            j += 2
            break
          }
          j++
        }
        i = j
        continue
      }
      if (next === "P" || next === "^" || next === "_" || next === "X") {
        // DCS, PM, APC, SOS: skip to ST.
        let j = i + 2
        while (j < text.length) {
          if (text[j] === "\x1b" && text[j + 1] === "\\") {
            j += 2
            break
          }
          j++
        }
        i = j
        continue
      }
      i += 2
      continue
    }

    if (ch === "\n") {
      flush()
      lines.push([])
      endedWithNewline = true
      i += 1
      continue
    }

    if (ch === "\t") {
      buffer += "    "
      endedWithNewline = false
      i += 1
      continue
    }

    if (isControl(ch)) {
      i += 1
      continue
    }

    buffer += ch
    endedWithNewline = false
    i += 1
  }

  flush()
  if (endedWithNewline && lines[lines.length - 1].length === 0) lines.pop()
  return lines
}
