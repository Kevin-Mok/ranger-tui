import type { ReactNode } from "react"
import type { Arrange } from "../state.ts"
import type { Command, Deps, LoadedConfig } from "../types.ts"

export interface AppProps {
  deps: Deps; config: LoadedConfig; cwd: string; select?: string; arrange: Arrange
  parse: (line: string) => Command
  expand: typeof import("../command.ts").expand
  onQuit: () => void
}

export function App(props: AppProps): ReactNode {
  throw new Error("todo")
}
