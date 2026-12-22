import { RGBA, SyntaxStyle, createTextAttributes, type MouseEvent as TuiMouseEvent } from "@opentui/core"
import { useEffect, useMemo, useState, type ReactNode } from "react"
import { useRenderer } from "@opentui/react"
import type { Arrange } from "../state.ts"
import type { Color, Preview, Settings, Span } from "../types.ts"
import { makeTheme } from "../theme.ts"
import { Pane } from "./pane.tsx"

export interface PreviewPaneProps {
  path?: string
  loading: boolean
  preview: Preview
  settings: Settings
  arrange: Arrange
  rows: number
  columns: number
}

// Palette slots only; the theme owns every colour.
const theme = makeTheme()

function colourOf(value: Color | undefined): RGBA {
  if (value === undefined) return theme.fg
  if (typeof value === "number") return RGBA.fromIndex(value)
  return RGBA.fromInts(value[0], value[1], value[2])
}

function attributesOf(span: Span): number {
  return createTextAttributes({
    bold: span.bold === true,
    dim: span.dim === true,
    italic: span.italic === true,
    underline: span.underline === true,
  })
}

interface Piece { text: string; fg: RGBA; bg?: RGBA; attributes: number }

// Clip a styled line cell by cell so nothing escapes the column budget.
function clip(spans: Span[], columns: number): Piece[] {
  const pieces: Piece[] = []
  let used = 0
  for (const span of spans) {
    if (used >= columns) break
    const fg = colourOf(span.fg)
    const bg = span.bg === undefined ? undefined : colourOf(span.bg)
    const attributes = attributesOf(span)
    let text = ""
    for (const character of span.text) {
      const size = Bun.stringWidth(character)
      if (used + size > columns) break
      text += character
      used += size
    }
    if (text !== "") pieces.push({ text, fg, bg, attributes })
  }
  return pieces
}

function linesOf(text: string, rows: number, columns: number): string[] {
  return text.split("\n").slice(0, rows).map((line) => fitText(line, columns))
}

function fitText(text: string, width: number): string {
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

export function PreviewPane(props: PreviewPaneProps): ReactNode {
  const { path, loading, preview, settings, arrange, rows, columns } = props
  const renderer = useRenderer()
  const [offset, setOffset] = useState(0)
  const [imageError, setImageError] = useState(false)

  // A new path starts at the top of its preview.
  useEffect(() => {
    setOffset(0)
    setImageError(false)
  }, [path])

  const syntax = useMemo(
    () => SyntaxStyle.fromStyles({
      default: { fg: theme.fg },
      "markup.heading": { fg: theme.accent, bold: true },
    }, renderer.nativeScene),
    [renderer],
  )

  if (rows <= 0 || columns <= 0) return null

  const lines = preview.kind === "text" ? preview.lines : []
  const maxOffset = Math.max(0, lines.length - rows)
  const start = Math.min(offset, maxOffset)
  const scroll = (event: TuiMouseEvent) => {
    if (preview.kind !== "text") return
    const direction = event.scroll?.direction
    if (direction !== "up" && direction !== "down") return
    const step = direction === "down" ? 3 : -3
    setOffset((value) => Math.min(maxOffset, Math.max(0, value + step)))
  }

  if (loading) {
    return (
      <box width={columns} height={rows}>
        <text fg={theme.dim}>{fitText("Loading...", columns)}</text>
      </box>
    )
  }

  switch (preview.kind) {
    case "dir": {
      const arranged = arrange(preview.entries, settings, "")
      return (
        <Pane
          entries={arranged}
          cursor={arranged[0]?.path}
          rows={rows}
          columns={columns}
          showSize
        />
      )
    }
    case "text": {
      const shown = lines.slice(start, start + rows)
      return (
        <box width={columns} height={rows} flexDirection="column" onMouseScroll={scroll}>
          {shown.map((line, at) => {
            const pieces = clip(line, columns)
            return (
              <text key={at}>
                {pieces.length === 0 ? " " : pieces.map((piece, index) => (
                  <span
                    key={index}
                    fg={piece.fg}
                    bg={piece.bg}
                    attributes={piece.attributes}
                  >
                    {piece.text}
                  </span>
                ))}
              </text>
            )
          })}
        </box>
      )
    }
    case "markdown":
      return (
        <scrollbox width={columns} height={rows}>
          <markdown content={preview.text} syntaxStyle={syntax} />
        </scrollbox>
      )
    case "image":
      if (imageError) {
        return (
          <box width={columns} height={rows}>
            <text fg={theme.error}>{fitText("Cannot show this image", columns)}</text>
          </box>
        )
      }
      return (
        <box width={columns} height={rows}>
          <image
            source={preview.source}
            onError={() => setImageError(true)}
            style={{ width: columns, height: rows }}
          />
        </box>
      )
    case "info":
      return (
        <box width={columns} height={rows} flexDirection="column">
          {linesOf(preview.text, rows, columns).map((line, at) => (
            <text key={at} fg={theme.fg}>{line}</text>
          ))}
        </box>
      )
    case "none":
      return <box width={columns} height={rows} />
  }
}
