import type { KeyMapLike, KeyResult, LoadedConfig, Settings } from "./types.ts"

export const DEFAULTS: Settings = {
  columnRatios: [1, 3, 4], showHidden: false, hiddenFilter: /^\./,
  sort: "natural", sortReverse: false, dirsFirst: true, ignoreCase: true,
  previewFiles: true, previewDirs: true, previewImages: true, mouse: true,
}

export function tokenize(keys: string): string[] {
  throw new Error("todo")
}

export function keyToken(key: { name: string; sequence: string; ctrl: boolean; shift: boolean; meta: boolean }): string {
  throw new Error("todo")
}

export class KeyMap implements KeyMapLike {
  bind(keys: string, line: string): void { throw new Error("todo") }
  copy(source: string, target: string): void { throw new Error("todo") }
  press(token: string): KeyResult { throw new Error("todo") }
  reset(): void { throw new Error("todo") }
  list(): { key: string; line: string }[] { throw new Error("todo") }
  unreachable(): string[] { throw new Error("todo") }
}

export async function loadConfig(confdir: string): Promise<LoadedConfig> {
  throw new Error("todo")
}
