import type { Command } from "./types.ts"

export function parseCommand(line: string): Command {
  throw new Error("todo")
}

export function expand(text: string, ctx: { current?: string; selected: string[]; dir: string }): string {
  throw new Error("todo")
}
