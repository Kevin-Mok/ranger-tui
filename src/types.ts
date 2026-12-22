export interface Entry {
  name: string; path: string            // path is absolute
  isDir: boolean                        // true for a link to a directory
  isLink: boolean; broken: boolean
  size: number; mode: number; mtimeMs: number; ctimeMs: number; atimeMs: number
}
export type SortKey = "basename" | "natural" | "size" | "mtime" | "ctime" | "atime" | "extension"
export interface Settings {
  columnRatios: number[]; showHidden: boolean; hiddenFilter: RegExp
  sort: SortKey; sortReverse: boolean; dirsFirst: boolean; ignoreCase: boolean
  previewFiles: boolean; previewDirs: boolean; previewImages: boolean; mouse: boolean
}
export type Command =
  | { type: "move"; dx: -1 | 0 | 1; dy: number; to?: number; pages: boolean }
  | { type: "cd"; path: string; resolve: boolean }
  | { type: "history"; by: number }
  | { type: "tab-new"; path?: string } | { type: "tab-close" }
  | { type: "tab-move"; by: number } | { type: "tab-open"; n: number }
  | { type: "mark"; all: boolean; value: boolean | "toggle" }
  | { type: "buffer"; op: "copy" | "cut"; mode: "set" | "add" | "remove" | "toggle" }
  | { type: "uncut" } | { type: "paste"; overwrite: boolean } | { type: "delete" }
  | { type: "console"; text: string }
  | { type: "rename"; to: string } | { type: "rename-prompt"; at: "start" | "end" | "stem" }
  | { type: "touch"; name: string } | { type: "mkdir"; name: string }
  | { type: "shell"; line: string; flags: string } | { type: "open-with"; app: string; flags: string }
  | { type: "edit" } | { type: "fzf" }
  | { type: "set"; key: keyof Settings; value: string | "toggle" }
  | { type: "search"; pattern: string } | { type: "search-next"; forward: boolean }
  | { type: "filter"; pattern: string }
  | { type: "bookmark"; op: "enter" | "set" | "unset"; key: string }
  | { type: "yank"; what: "path" | "dir" | "name" }
  | { type: "reload" } | { type: "reload-config" } | { type: "reset" } | { type: "abort" }
  | { type: "help" } | { type: "quit"; all: boolean }
  | { type: "chain"; commands: Command[] }
  | { type: "unsupported"; line: string }
export type Color = number | [number, number, number]        // palette slot 0-255, or RGB
export interface Span { text: string; fg?: Color; bg?: Color; bold?: boolean; dim?: boolean; italic?: boolean; underline?: boolean }
export type Preview =
  | { kind: "dir"; entries: Entry[] } | { kind: "text"; lines: Span[][] }
  | { kind: "markdown"; text: string } | { kind: "image"; source: string | Uint8Array }
  | { kind: "info"; text: string } | { kind: "none" }
export interface FileOps {
  copy(sources: string[], dir: string, overwrite: boolean): Promise<string[]>   // resulting paths
  move(sources: string[], dir: string, overwrite: boolean): Promise<string[]>
  remove(paths: string[]): Promise<void>
  rename(path: string, name: string): Promise<string>
  touch(dir: string, name: string): Promise<string>
  mkdir(dir: string, name: string): Promise<string>
}
export interface Bookmarks { get(key: string): Promise<string | undefined>; set(key: string, path: string): Promise<void>; unset(key: string): Promise<void> }
export interface Deps {
  list(dir: string): Promise<Entry[]>
  preview(entry: Entry, settings: Settings, signal: AbortSignal): Promise<Preview>
  ops: FileOps; bookmarks: Bookmarks
  shell(line: string, cwd: string, flags: string): Promise<number>  // exit code
  open(path: string, app?: string, flags?: string): Promise<number>
  edit(path: string): Promise<number>
  pick(cwd: string): Promise<string | undefined>                    // fzf
  yank(text: string): boolean
  setMouse(on: boolean): void
  reloadConfig(): Promise<LoadedConfig>
}
export interface LoadedConfig { settings: Settings; keys: KeyMapLike; unsupported: { key: string; line: string }[] }
export type KeyResult = { state: "pending"; typed: string } | { state: "none" } | { state: "match"; line: string; count?: number }
export interface KeyMapLike { press(token: string): KeyResult; reset(): void; list(): { key: string; line: string }[]; unreachable(): string[] }
