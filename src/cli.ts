#!/usr/bin/env bun
import { stat } from "node:fs/promises"
import { homedir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { parseCommand } from "./command.ts"
import { loadConfig } from "./config.ts"
import { arrange, listDir } from "./files.ts"
import type { LoadedConfig } from "./types.ts"

const HELP = `Usage: ranger-tui [PATH] [options]
  PATH               directory to open, or a file to open selected in its directory
  --selectfile PATH  select this file inside PATH
  --confdir DIR      ranger config directory (default: ~/.config/ranger)
  --datadir DIR      directory of the bookmarks file (default: ~/.local/share/ranger)
  --plain            print one name per line
  --json             print the entries as JSON
  --check-config     print key totals, unreachable keys and unsupported bindings
  --help             show this help`

interface Options {
  path?: string
  select?: string
  confdir: string
  datadir: string
  plain: boolean
  json: boolean
  check: boolean
  help: boolean
}

function fail(message: string): never {
  console.error(message)
  process.exit(2)
}

function parseArguments(args: string[]): Options {
  const options: Options = {
    confdir: join(homedir(), ".config/ranger"),
    datadir: join(homedir(), ".local/share/ranger"),
    plain: false,
    json: false,
    check: false,
    help: false,
  }

  for (let at = 0; at < args.length; at++) {
    const arg = args[at]!
    if (arg === "--help") options.help = true
    else if (arg === "--plain") options.plain = true
    else if (arg === "--json") options.json = true
    else if (arg === "--check-config") options.check = true
    else if (arg === "--selectfile" || arg === "--confdir" || arg === "--datadir") {
      const value = args[at + 1]
      if (value === undefined) fail(`${arg} needs a value`)
      at += 1
      if (arg === "--selectfile") options.select = resolve(value)
      else if (arg === "--confdir") options.confdir = resolve(value)
      else options.datadir = resolve(value)
    } else if (arg.startsWith("-") && arg !== "-") {
      fail(`Unknown option ${arg}`)
    } else if (options.path === undefined) {
      options.path = arg
    } else {
      fail(`Unexpected argument ${arg}`)
    }
  }

  if (options.plain && options.json) fail("Use only one of --plain or --json")
  return options
}

async function startDirectory(options: Options): Promise<{ cwd: string; select?: string }> {
  if (options.path !== undefined) {
    let info
    try {
      info = await stat(options.path)
    } catch {
      fail(`Cannot read ${options.path}`)
    }
    if (info.isDirectory()) {
      if (options.select !== undefined) await checkSelect(options.select)
      return { cwd: resolve(options.path), select: options.select }
    }
    return { cwd: dirname(resolve(options.path)), select: options.select ?? resolve(options.path) }
  }
  if (options.select !== undefined) {
    await checkSelect(options.select)
    return { cwd: dirname(options.select), select: options.select }
  }
  return { cwd: process.cwd() }
}

async function checkSelect(path: string): Promise<void> {
  try {
    await stat(path)
  } catch {
    fail(`Cannot read ${path}`)
  }
}

function report(config: LoadedConfig, json: boolean): void {
  const reachable = config.keys.list()
  const unreachable = config.keys.unreachable()
  const unsupported = [
    ...config.unsupported,
    ...reachable.filter(({ line }) => parseCommand(line).type === "unsupported"),
  ]
  const total = reachable.length + unreachable.length
  if (json) {
    console.log(JSON.stringify({ total, reachable: reachable.length, unreachable, unsupported }))
    return
  }
  console.log(`keys: ${total}`)
  console.log(`reachable: ${reachable.length}`)
  console.log(`unreachable: ${unreachable.length}`)
  for (const key of unreachable) console.log(`  ${key}`)
  console.log(`unsupported: ${unsupported.length}`)
  for (const item of unsupported) console.log(`  ${item.key ? `${item.key}  ` : ""}${item.line}`)
}

const options = parseArguments(process.argv.slice(2))
if (options.help) {
  console.log(HELP)
} else {
  const config = await loadConfig(options.confdir)
  if (options.check) {
    report(config, options.json)
  } else {
    const start = await startDirectory(options)
    if (options.json || options.plain || !process.stdin.isTTY || !process.stdout.isTTY) {
      const entries = arrange(await listDir(start.cwd), config.settings, "")
      if (options.json) console.log(JSON.stringify(entries, null, 2))
      else for (const entry of entries) console.log(entry.name)
    } else {
      // One dynamic import: the plain paths never load the native renderer.
      const { runTui } = await import("./tui.tsx")
      await runTui({
        cwd: start.cwd,
        select: start.select,
        confdir: options.confdir,
        datadir: options.datadir,
      })
    }
  }
}
