import type { ReactNode } from "react"
import type { Arrange } from "../state.ts"
import type { Preview, Settings } from "../types.ts"

export interface PreviewPaneProps {
  path?: string
  loading: boolean
  preview: Preview
  settings: Settings
  arrange: Arrange
  rows: number
  columns: number
}

export function PreviewPane(props: PreviewPaneProps): ReactNode { throw new Error("todo") }
