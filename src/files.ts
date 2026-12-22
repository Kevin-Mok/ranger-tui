import type { Bookmarks, Entry, FileOps, Settings } from "./types.ts"

export async function listDir(dir: string): Promise<Entry[]> {
  throw new Error("todo")
}

export function arrange(entries: Entry[], settings: Settings, filter: string): Entry[] {
  throw new Error("todo")
}

const todo = async (): Promise<never> => { throw new Error("todo") }
export const ops: FileOps = { copy: todo, move: todo, remove: todo, rename: todo, touch: todo, mkdir: todo }

export function bookmarkFile(path: string): Bookmarks {
  throw new Error("todo")
}
