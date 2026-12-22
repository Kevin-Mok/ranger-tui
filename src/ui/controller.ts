import type { Arrange, State } from "../state.ts"
import type { Command, Deps, LoadedConfig, Preview } from "../types.ts"

export interface ControllerProps {
  deps: Deps; config: LoadedConfig; cwd: string; select?: string; arrange: Arrange
  parse: (line: string) => Command
  expand: typeof import("../command.ts").expand
  onQuit: () => void
}

export type Mode =
  | { kind: "browse" }
  | { kind: "console"; text: string; cursor: number }  // text as last set by the controller
  | { kind: "confirm"; title: string; names: string[] } // up to five names
  | { kind: "help" }

/** Immutable snapshot. getView() returns the same object until something changes. */
export interface View {
  state: State
  mode: Mode
  message: string
  pending: string // keys typed so far
  busy: boolean   // a file operation is running
  preview: { path?: string; loading: boolean; value: Preview }
}

export class Controller {
  constructor(props: ControllerProps) { throw new Error("todo") }
  getView = (): View => { throw new Error("todo") }
  subscribe = (listener: () => void): (() => void) => { throw new Error("todo") }
  start(): void { throw new Error("todo") }
  stop(): void { throw new Error("todo") }
  /** Rows visible in the main pane, for page moves. */
  setPage(rows: number): void { throw new Error("todo") }
  /** A key token from keyToken(). Ignored in console mode except <esc>, <up> and <down>. */
  key(token: string): void { throw new Error("todo") }
  /** The console text changed by typing. */
  input(text: string): void { throw new Error("todo") }
  submit(text: string): void { throw new Error("todo") }
  /** Mouse: select a row, or open it when it is already the current one. */
  click(path: string): void { throw new Error("todo") }
  /** Go to a directory: header path parts and parent-pane rows. */
  goto(dir: string, select?: string): void { throw new Error("todo") }
  /** Mouse wheel over the main pane. */
  scroll(rows: number): void { throw new Error("todo") }
}
