import type { Command, Entry, Settings } from "./types.ts"

export interface Tab { cwd: string; history: string[]; at: number }
export interface State {
  tabs: Tab[]; tab: number; dirs: ReadonlyMap<string, Entry[]>; cursor: ReadonlyMap<string, string>
  marked: ReadonlySet<string>; buffer: { op: "copy" | "cut"; paths: string[] }
  filter: string; search: string; settings: Settings
}
export type Arrange = (entries: Entry[], settings: Settings, filter: string) => Entry[]
export function initial(cwd: string, settings: Settings, select?: string): State {
  throw new Error("todo")
}
export function visible(s: State, arrange: Arrange, dir?: string): Entry[] {
  throw new Error("todo")
}
export function current(s: State, arrange: Arrange): Entry | undefined {
  throw new Error("todo")
}
export function targets(s: State, arrange: Arrange): string[] {   // marked in cwd, else current
  throw new Error("todo")
}
export function loaded(s: State, dir: string, entries: Entry[]): State {
  throw new Error("todo")
}
export function select(s: State, path: string): State {
  throw new Error("todo")
}
export function apply(s: State, c: Command, ctx: { arrange: Arrange; page: number; count?: number }): State {
  throw new Error("todo")
}
