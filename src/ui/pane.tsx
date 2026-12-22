import type { ReactNode } from "react"
import type { Entry } from "../types.ts"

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

export function formatSize(bytes: number): string { throw new Error("todo") }
export function safeName(name: string): string { throw new Error("todo") }
export function Pane(props: PaneProps): ReactNode { throw new Error("todo") }
