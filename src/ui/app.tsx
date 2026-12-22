import { createTextAttributes, type InputRenderable } from "@opentui/core"
import { useKeyboard, useTerminalDimensions } from "@opentui/react"
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react"
import type { ReactNode } from "react"
import { keyToken } from "../config.ts"
import { current, visible } from "../state.ts"
import { makeTheme } from "../theme.ts"
import type { Entry } from "../types.ts"
import { Controller, type ControllerProps } from "./controller.ts"
import { Pane, formatSize, safeName } from "./pane.tsx"
import { PreviewPane } from "./preview-pane.tsx"

export type AppProps = ControllerProps

const INVERSE = createTextAttributes({ inverse: true })
const DIM = createTextAttributes({ dim: true })

function parentOf(dir: string): string {
  const trimmed = dir.length > 1 && dir.endsWith("/") ? dir.slice(0, -1) : dir
  const slash = trimmed.lastIndexOf("/")
  if (slash < 0) return "."
  return slash === 0 ? "/" : trimmed.slice(0, slash)
}

function baseName(dir: string): string {
  const trimmed = dir.length > 1 && dir.endsWith("/") ? dir.slice(0, -1) : dir
  const slash = trimmed.lastIndexOf("/")
  if (slash < 0) return trimmed
  return trimmed.slice(slash + 1) || "/"
}

interface Part {
  label: string
  path: string
}

/** Split a path into clickable parts. */
function partsOf(dir: string): Part[] {
  const names = dir.split("/").filter((name) => name !== "")
  if (names.length === 0) return [{ label: "/", path: "/" }]
  const parts: Part[] = []
  if (dir.startsWith("/")) parts.push({ label: "/", path: "/" })
  let at = dir.startsWith("/") ? "" : "."
  for (const name of names) {
    if (at === "") at = `/${name}`
    else if (at === ".") at = name
    else at = `${at}/${name}`
    parts.push({ label: safeName(name), path: at })
  }
  return parts
}

function shownParts(parts: Part[]): { text: string; path: string }[] {
  return parts.map((part, index) => ({
    text: part.label === "/" ? "/" : part.label + (index === parts.length - 1 ? "" : "/"),
    path: part.path,
  }))
}

function widthOf(parts: { text: string }[]): number {
  return parts.reduce((sum, part) => sum + part.text.length, 0)
}

/** Drop parts from the left until the path fits, marking the cut with an ellipsis. */
function fitParts(parts: Part[], available: number): { text: string; path: string }[] {
  let rest = parts
  let cut = false
  const width = (list: Part[]) => widthOf(shownParts(list))
  while (rest.length > 1 && width(rest) + 2 > available) {
    rest = rest.slice(1)
    cut = true
  }
  const shown = shownParts(rest)
  if (cut) shown.unshift({ text: "…/", path: parentOf(rest[0]?.path ?? "/") })
  return shown
}

function permissions(entry: Entry): string {
  const kind = entry.isLink ? "l" : entry.isDir ? "d" : "-"
  const bits: [number, string][] = [
    [0o400, "r"], [0o200, "w"], [0o100, "x"],
    [0o040, "r"], [0o020, "w"], [0o010, "x"],
    [0o004, "r"], [0o002, "w"], [0o001, "x"],
  ]
  let out = kind
  for (const [bit, letter] of bits) out += (entry.mode & bit) !== 0 ? letter : "-"
  return out
}

function stamp(ms: number): string {
  const date = new Date(ms)
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function splitWidth(total: number, ratios: number[]): number[] {
  const sum = ratios.reduce((a, b) => a + b, 0) || ratios.length
  const widths = ratios.map((ratio) => Math.max(1, Math.floor((total * ratio) / sum)))
  const used = widths.reduce((a, b) => a + b, 0)
  widths[widths.length - 1] = Math.max(1, widths[widths.length - 1]! + (total - used))
  return widths
}

function consoleKey(token: string): boolean {
  return token === "<esc>" || token === "<up>" || token === "<down>" || token === "<c-c>"
}

export function App(props: AppProps): ReactNode {
  const [controller] = useState(() => new Controller(props))
  const view = useSyncExternalStore(controller.subscribe, controller.getView)
  const { width, height } = useTerminalDimensions()
  const theme = useMemo(() => makeTheme(), [])
  const [helpOffset, setHelpOffset] = useState(0)
  const input = useRef<InputRenderable | null>(null)

  const mode = view.mode
  const state = view.state
  const tab = state.tabs[state.tab]!
  const cwd = tab.cwd
  const names = mode.kind === "confirm" ? mode.names.slice(0, 5) : []
  const bodyRows = Math.max(0, height - 2 - names.length)
  const small = width < 40 || height < 10

  const keyRows = props.config.keys.list()
  const unreachable = props.config.keys.unreachable().length
  const helpTotal = keyRows.length + (unreachable > 0 ? 1 : 0)
  const maxHelp = Math.max(0, helpTotal - bodyRows)

  useKeyboard((key) => {
    const token = keyToken(key)
    const before = controller.getView().mode
    if (before.kind === "console") {
      if (consoleKey(token)) {
        key.preventDefault()
        controller.key(token)
      }
      return
    }
    if (before.kind === "help" && (token === "j" || token === "k")) {
      key.preventDefault()
      setHelpOffset((at) => Math.max(0, Math.min(maxHelp, at + (token === "j" ? 1 : -1))))
      return
    }
    controller.key(token)
    const after = controller.getView().mode
    if (after.kind === "console") key.preventDefault()
    if (after.kind === "help" && before.kind !== "help") setHelpOffset(0)
  })

  useEffect(() => {
    controller.start()
    return () => controller.stop()
  }, [controller])

  useEffect(() => {
    controller.setPage(bodyRows)
  }, [controller, bodyRows])

  const helpOpen = mode.kind === "help"
  useEffect(() => {
    if (!helpOpen) setHelpOffset(0)
  }, [helpOpen])

  // Text the user typed. The input already shows it, with the cursor where they left it.
  const typed = useRef<string | undefined>(undefined)
  const consoleText = mode.kind === "console" ? mode.text : ""
  const cursor = mode.kind === "console" ? mode.cursor : 0
  useEffect(() => {
    const field = input.current
    if (!field) return
    if (typed.current === consoleText) return
    typed.current = undefined
    if (field.value !== consoleText) field.value = consoleText
    field.cursorOffset = cursor
  }, [consoleText, cursor])

  if (small) {
    return (
      <box width={width} height={height}>
        <text>Need 40x10</text>
      </box>
    )
  }

  const tabsWidth = state.tabs.length >= 2
    ? state.tabs.reduce((sum, each, index) => sum + ` ${index + 1} ${safeName(baseName(each.cwd))} `.length, 0)
    : 0
  const pathParts = fitParts(partsOf(cwd), Math.max(1, width - tabsWidth))

  const list = visible(state, props.arrange)
  const selected = current(state, props.arrange)
  const parentDir = parentOf(cwd)
  const parentEntries = parentDir === cwd ? [] : visible(state, props.arrange, parentDir)
  const emptyText = (dir: string) => state.dirs.has(dir) || view.message !== "" ? "Nothing here" : "Loading..."
  const parentCursor = cwd
  const markedCount = state.marked.size
  const bufferCount = state.buffer.paths.length
  const cut = state.buffer.op === "cut" && bufferCount > 0 ? new Set(state.buffer.paths) : undefined
  const position = selected === undefined ? 0 : list.findIndex((entry) => entry.path === selected.path) + 1

  const three = width >= 100
  const two = width >= 60
  const ratios = state.settings.columnRatios
  const widths = three
    ? splitWidth(width, [ratios[0] ?? 1, ratios[1] ?? 3, ratios[2] ?? 4])
    : two
      ? splitWidth(width, [ratios[1] ?? 3, ratios[2] ?? 4])
      : [width]
  const currentColumns = three ? widths[1]! : widths[0]!
  const previewColumns = widths[widths.length - 1]!

  const helpLines: { text: string; dim?: boolean }[] = keyRows.map((row) => ({
    text: `${safeName(row.key)}  ${row.line}`,
  }))
  if (unreachable > 0) helpLines.push({ text: `${unreachable} keys cannot be reached`, dim: true })
  const offset = Math.min(helpOffset, Math.max(0, helpLines.length - bodyRows))
  const helpShown = helpLines.slice(offset, offset + bodyRows)

  const footer = (): ReactNode => {
    if (mode.kind === "console") {
      return (
        <box height={1} flexDirection="row" flexShrink={0}>
          <text>:</text>
          <input
            ref={input}
            value={mode.text}
            focused
            flexGrow={1}
            onInput={(text) => {
              typed.current = text
              controller.input(text)
            }}
            onSubmit={(text) => controller.submit(text)}
          />
          <text fg={theme.dim}>  enter run  esc close</text>
        </box>
      )
    }
    if (mode.kind === "confirm") {
      return (
        <box height={1} flexDirection="row" flexShrink={0}>
          <text fg={theme.fg}>{`${mode.title} y/n`}</text>
        </box>
      )
    }
    if (mode.kind === "help") {
      return (
        <box height={1} flexDirection="row" flexShrink={0}>
          <text fg={theme.dim} attributes={DIM}>esc close</text>
        </box>
      )
    }
    return (
      <box height={1} flexDirection="row" flexShrink={0}>
        {view.message !== "" ? (
          <text fg={theme.accent}>{view.message}</text>
        ) : selected !== undefined ? (
          <text fg={theme.fg}>{`${permissions(selected)} ${formatSize(selected.size)} ${stamp(selected.mtimeMs)}`}</text>
        ) : null}
        <box flexGrow={1} />
        {view.pending !== "" ? <text fg={theme.dim}>{`pending ${view.pending}`}</text> : null}
        {markedCount > 0 ? <text fg={theme.ok}>{`  ${markedCount} marked`}</text> : null}
        {bufferCount > 0 ? (
          <text fg={theme.accent}>{`  ${bufferCount} ${state.buffer.op === "copy" ? "copied" : "cut"}`}</text>
        ) : null}
        <text fg={theme.fg}>{`  ${position}/${list.length}`}</text>
      </box>
    )
  }

  return (
    <box flexDirection="column" width="100%" height="100%">
      <box height={1} flexDirection="row" flexShrink={0}>
        {state.tabs.length >= 2
          ? state.tabs.map((each, index) => (
              <box key={index}>
                <text
                  fg={theme.fg}
                  attributes={index === state.tab ? INVERSE : undefined}
                >{` ${index + 1} ${safeName(baseName(each.cwd))} `}</text>
              </box>
            ))
          : null}
        {pathParts.map((part, index) => (
          <box key={`${part.path}:${index}`} onMouseDown={() => controller.goto(part.path)}>
            <text fg={theme.accent}>{part.text}</text>
          </box>
        ))}
      </box>
      {mode.kind === "help" ? (
        <box
          height={bodyRows}
          width="100%"
          flexShrink={0}
          onMouseScroll={(event) => {
            const page = Math.max(1, Math.floor(bodyRows / 2))
            const rows = event.scroll?.direction === "up" ? -page : page
            setHelpOffset((at) => Math.max(0, Math.min(maxHelp, at + rows)))
          }}
        >
          <scrollbox height={bodyRows} width="100%">
            {helpShown.map((line, index) => (
              <text key={index} fg={line.dim ? theme.dim : theme.fg} attributes={line.dim ? DIM : undefined}>
                {line.text}
              </text>
            ))}
          </scrollbox>
        </box>
      ) : (
        <box height={bodyRows} flexDirection="row" flexShrink={0}>
          {three ? (
            <Pane
              entries={parentEntries}
              cursor={parentCursor}
              marked={state.marked}
              cut={cut}
              rows={bodyRows}
              columns={widths[0]!}
              empty={parentDir === cwd ? "" : emptyText(parentDir)}
              onSelect={(entry) => controller.goto(entry.isDir ? entry.path : parentDir, entry.path)}
            />
          ) : null}
          <Pane
            entries={list}
            cursor={selected?.path}
            marked={state.marked}
            cut={cut}
            rows={bodyRows}
            columns={currentColumns}
            showSize
            empty={emptyText(cwd)}
            onSelect={(entry) => controller.click(entry.path)}
            onScroll={(rows) => controller.scroll(rows)}
          />
          {two ? (
            <PreviewPane
              path={view.preview.path}
              loading={view.preview.loading}
              preview={view.preview.value}
              settings={state.settings}
              arrange={props.arrange}
              rows={bodyRows}
              columns={previewColumns}
            />
          ) : null}
        </box>
      )}
      {names.length > 0 ? (
        <box flexDirection="column" height={names.length} flexShrink={0}>
          {names.map((name, index) => (
            <text key={index} fg={theme.fg}>{safeName(name)}</text>
          ))}
        </box>
      ) : null}
      {footer()}
    </box>
  )
}
