import { createTextAttributes, type MouseEvent as TuiMouseEvent } from "@opentui/core"
import type { ReactNode } from "react"
import type { Entry } from "../types.ts"
import { makeTheme } from "../theme.ts"

export interface PaneProps {
  entries: Entry[]
  cursor?: string              // path of the highlighted entry
  marked?: ReadonlySet<string>
  cut?: ReadonlySet<string>
  rows: number                 // height in rows
  columns: number              // width in cells
  showSize?: boolean
  empty?: string               // text when there are no entries
  onSelect?: (entry: Entry) => void
  onScroll?: (rows: number) => void
}

// Palette slots only; the theme owns every colour.
const theme = makeTheme()

const ICONS = {
  directory: "\uf07b",
  file: "\uf15b",
  image: "\uf1c5",
  pdf: "\uf1c1",
  archive: "\uf1c6",
  code: "\uf1c9",
  text: "\uf15c",
} as const

const EXTENSIONS = {
  image: new Set(["png", "jpg", "jpeg", "gif", "bmp", "webp", "svg", "ico", "tif", "tiff", "avif", "heic"]),
  pdf: new Set(["pdf"]),
  archive: new Set(["zip", "tar", "gz", "bz2", "xz", "7z", "rar", "zst", "tgz", "tbz", "txz", "lz", "lzma", "jar"]),
  code: new Set([
    "ts", "tsx", "js", "jsx", "mjs", "cjs", "py", "pyi", "rb", "rs", "go", "c", "h", "cc", "cpp",
    "hpp", "cs", "java", "kt", "kts", "swift", "php", "pl", "lua", "sh", "bash", "zsh", "fish",
    "sql", "json", "yaml", "yml", "toml", "ini", "conf", "html", "htm", "css", "scss", "sass",
    "less", "vue", "svelte", "astro", "ex", "exs", "erl", "hs", "ml", "clj", "scala", "zig", "v",
    "nim", "asm", "s",
  ]),
  text: new Set(["txt", "md", "markdown", "log", "rst", "org", "adoc", "csv", "tsv", "tex"]),
} as const

function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".")
  if (dot <= 0) return ""
  return name.slice(dot + 1).toLowerCase()
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  const units = ["K", "M", "G", "T", "P", "E"]
  let value = bytes / 1024
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit++
  }
  // One decimal below ten, whole numbers above it.
  const digits = value < 10 ? value.toFixed(1) : String(Math.round(value))
  return `${digits} ${units[unit]}`
}

export function safeName(name: string): string {
  return name.replace(/[\u0000-\u001f\u007f-\u009f]/g, "\ufffd")
}

// The list draws the short form: "1.5K" rather than "1.5 K".
function sizeLabel(bytes: number): string {
  return formatSize(bytes).replace(" ", "")
}

function iconOf(entry: Entry): string {
  if (entry.isDir) return ICONS.directory
  const extension = extensionOf(entry.name)
  if (EXTENSIONS.image.has(extension)) return ICONS.image
  if (EXTENSIONS.pdf.has(extension)) return ICONS.pdf
  if (EXTENSIONS.archive.has(extension)) return ICONS.archive
  if (EXTENSIONS.code.has(extension)) return ICONS.code
  if (EXTENSIONS.text.has(extension)) return ICONS.text
  return ICONS.file
}

// Cut a string to `width` cells, marking the loss with an ellipsis.
function fit(text: string, width: number): string {
  if (width <= 0) return ""
  if (Bun.stringWidth(text) <= width) return text
  const ellipsis = "…"
  const budget = width - Bun.stringWidth(ellipsis)
  let out = ""
  let used = 0
  for (const character of text) {
    const size = Bun.stringWidth(character)
    if (used + size > budget) break
    out += character
    used += size
  }
  return `${out}${ellipsis}`
}

function padRight(text: string, width: number): string {
  const gap = width - Bun.stringWidth(text)
  return gap > 0 ? `${text}${" ".repeat(gap)}` : text
}

function padLeft(text: string, width: number): string {
  const gap = width - Bun.stringWidth(text)
  return gap > 0 ? `${" ".repeat(gap)}${text}` : text
}

// Keep the cursor inside the window, three rows away from the bottom edge
// whenever the list is long enough to allow it.
function windowStart(total: number, index: number, rows: number): number {
  if (total <= rows) return 0
  const margin = 3
  const last = total - rows
  const bottom = Math.max(0, index - (rows - 1 - margin))
  return Math.min(last, bottom, Math.max(0, index - margin))
}

function rowFor(
  entry: Entry,
  marked: boolean,
  showSize: boolean,
  columns: number,
): string {
  const mark = marked ? "*" : " "
  if (columns <= 0) return ""
  const prefix = `${mark}${iconOf(entry)} `
  if (Bun.stringWidth(prefix) >= columns) return padRight(fit(prefix, columns), columns)

  const size = showSize && !entry.isDir ? ` ${sizeLabel(entry.size)} ` : ""
  const rest = Math.max(0, columns - Bun.stringWidth(prefix))
  const sizeWidth = Math.min(Bun.stringWidth(size), rest)
  const nameWidth = rest - sizeWidth

  let name = safeName(entry.name)
  const suffix = entry.isLink ? "@" : ""
  if (nameWidth <= Bun.stringWidth(suffix)) {
    name = fit(name + suffix, nameWidth)
  } else {
    const suffixWidth = Bun.stringWidth(suffix)
    name = fit(name, nameWidth - suffixWidth) + suffix
  }

  return prefix + padRight(name, nameWidth) + padLeft(size, sizeWidth)
}

export function Pane(props: PaneProps): ReactNode {
  const {
    entries, cursor, marked, cut, rows, columns,
    showSize = false, empty = "", onSelect, onScroll,
  } = props
  if (rows <= 0 || columns <= 0) return null

  const index = cursor === undefined ? -1 : entries.findIndex((entry) => entry.path === cursor)
  const start = windowStart(entries.length, Math.max(0, index), rows)
  const shown = entries.slice(start, start + rows)

  const scroll = (event: TuiMouseEvent) => {
    const direction = event.scroll?.direction
    if (direction !== "up" && direction !== "down") return
    onScroll?.(direction === "down" ? 3 : -3)
  }

  const lines: ReactNode[] = []
  if (entries.length === 0 && empty !== "") {
    lines.push(<text key="empty" fg={theme.dim}>{padRight(fit(empty, columns), columns)}</text>)
  }
  for (const [at, entry] of shown.entries()) {
    const selected = start + at === index
    const attributes = createTextAttributes({
      bold: entry.isDir,
      dim: cut !== undefined && cut.has(entry.path),
      inverse: selected,
    })
    lines.push(
      <box
        key={entry.path}
        width={columns}
        height={1}
        onMouseDown={onSelect ? (event: TuiMouseEvent) => {
          if (event.button === 0) onSelect(entry)
        } : undefined}
      >
        <text fg={entry.isDir ? theme.accent : theme.fg} attributes={attributes}>
          {rowFor(entry, marked !== undefined && marked.has(entry.path), showSize, columns)}
        </text>
      </box>,
    )
  }

  return (
    <box width={columns} height={rows} flexDirection="column" onMouseScroll={scroll}>
      {lines}
    </box>
  )
}
