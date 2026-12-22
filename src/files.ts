import { lstat, readdir, readFile, realpath, writeFile, rm, rename as fsRename, mkdir as fsMkdir, stat } from "node:fs/promises"
import { homedir } from "node:os"
import { basename, dirname, join, resolve, sep } from "node:path"
import type { Bookmarks, Entry, FileOps, Settings } from "./types.ts"

export async function listDir(dir: string): Promise<Entry[]> {
  const root = resolve(dir)
  const names = await readdir(root)
  const entries: Entry[] = []
  for (const name of names) {
    const path = join(root, name)
    let linkStats
    try {
      linkStats = await lstat(path)
    } catch {
      // The entry vanished (or cannot be inspected) while scanning.
      continue
    }
    const isLink = linkStats.isSymbolicLink()
    let stats = linkStats
    let broken = false
    if (isLink) {
      try {
        stats = await stat(path)
      } catch {
        broken = true
        stats = linkStats
      }
    }
    entries.push({
      name,
      path,
      isDir: !broken && stats.isDirectory(),
      isLink,
      broken,
      size: stats.size,
      mode: stats.mode,
      mtimeMs: stats.mtimeMs,
      ctimeMs: stats.ctimeMs,
      atimeMs: stats.atimeMs,
    })
  }
  return entries
}

function extensionOf(name: string): string {
  const at = name.lastIndexOf(".")
  return at <= 0 ? "" : name.slice(at + 1)
}

export function arrange(entries: Entry[], settings: Settings, filter: string): Entry[] {
  const needle = filter.toLowerCase()
  const collator = new Intl.Collator(undefined, {
    numeric: true,
    sensitivity: settings.ignoreCase ? "base" : "variant",
  })
  const normalize = (value: string) => (settings.ignoreCase ? value.toLowerCase() : value)
  const compareNames = (a: Entry, b: Entry) => {
    const left = normalize(a.name)
    const right = normalize(b.name)
    return left < right ? -1 : left > right ? 1 : 0
  }
  const compareExtensions = (a: Entry, b: Entry) => {
    const left = normalize(extensionOf(a.name))
    const right = normalize(extensionOf(b.name))
    return left < right ? -1 : left > right ? 1 : 0
  }

  const primary = (a: Entry, b: Entry): number => {
    switch (settings.sort) {
      case "natural":
        return collator.compare(a.name, b.name)
      case "basename":
        return compareNames(a, b)
      case "size":
        return b.size - a.size
      case "mtime":
        return b.mtimeMs - a.mtimeMs
      case "ctime":
        return b.ctimeMs - a.ctimeMs
      case "atime":
        return b.atimeMs - a.atimeMs
      case "extension": {
        const diff = compareExtensions(a, b)
        return diff !== 0 ? diff : compareNames(a, b)
      }
    }
  }

  const compare = (a: Entry, b: Entry): number => {
    const diff = primary(a, b)
    const ordered = settings.sortReverse ? -diff : diff
    if (ordered !== 0) return ordered
    return settings.sortReverse ? -compareNames(a, b) : compareNames(a, b)
  }

  const kept = entries.filter((entry) => {
    if (!settings.showHidden) {
      settings.hiddenFilter.lastIndex = 0
      if (settings.hiddenFilter.test(entry.name)) return false
    }
    return needle === "" || entry.name.toLowerCase().includes(needle)
  })

  const sorted = [...kept].sort(compare)
  if (!settings.dirsFirst) return sorted
  return [...sorted.filter((entry) => entry.isDir), ...sorted.filter((entry) => !entry.isDir)]
}

async function exists(path: string): Promise<boolean> {
  try {
    await lstat(path)
    return true
  } catch {
    return false
  }
}

async function runCommand(cmd: string[]): Promise<void> {
  const child = Bun.spawn({ cmd, stdout: "ignore", stderr: "pipe" })
  const stderr = new Response(child.stderr).text()
  const code = await child.exited
  const message = (await stderr).trim()
  if (code !== 0) {
    throw new Error(message || `${basename(cmd[0]!)} exited with ${code}`)
  }
}

function isInside(parent: string, child: string): boolean {
  return child === parent || child.startsWith(parent.endsWith(sep) ? parent : parent + sep)
}

// Compare real paths on both sides so a symlinked destination that resolves
// inside the source is still caught. An unresolvable destination cannot be
// inside an existing source; the tool reports it.
async function destinationIsInside(source: string, destination: string): Promise<boolean> {
  let sourceReal: string
  let destinationReal: string
  try {
    sourceReal = await realpath(source)
    destinationReal = await realpath(destination)
  } catch {
    return false
  }
  return isInside(sourceReal, destinationReal)
}

async function freeTarget(dir: string, name: string): Promise<string> {
  const first = join(dir, `${name}_`)
  if (!(await exists(first))) return first
  for (let index = 0; ; index++) {
    const candidate = join(dir, `${name}_${index}`)
    if (!(await exists(candidate))) return candidate
  }
}

async function transfer(
  operation: "copy" | "move",
  sources: string[],
  dir: string,
  overwrite: boolean,
): Promise<string[]> {
  const destDir = resolve(dir)
  const results: string[] = []
  for (const source of sources) {
    const sourcePath = resolve(source)
    const name = basename(sourcePath)
    const direct = join(destDir, name)

    let sourceIsDir = false
    try {
      sourceIsDir = (await lstat(sourcePath)).isDirectory()
    } catch {
      // Let the tool report a missing or unreadable source.
    }
    if (sourceIsDir && (await destinationIsInside(sourcePath, destDir))) {
      throw new Error(`Cannot ${operation} "${name}" into itself`)
    }

    let target = direct
    if (overwrite && direct === sourcePath) {
      throw new Error(`"${name}" is already here`)
    }
    if (await exists(direct)) {
      if (operation === "move" && direct === sourcePath) {
        if (overwrite) throw new Error(`"${name}" is already here`)
        results.push(sourcePath)
        continue
      }
      if (overwrite) target = direct
      else target = await freeTarget(destDir, name)
    }

    const cmd = operation === "copy" ? ["cp", "-aT", "--", sourcePath, target] : ["mv", "-T", "--", sourcePath, target]
    await runCommand(cmd)
    results.push(target)
  }
  return results
}

function validateName(name: string): void {
  if (name === "" || name === "." || name === ".." || name.includes("/")) {
    throw new Error(`Invalid name "${name}"`)
  }
}

export const ops: FileOps = {
  copy: (sources, dir, overwrite) => transfer("copy", sources, dir, overwrite),
  move: (sources, dir, overwrite) => transfer("move", sources, dir, overwrite),

  async remove(paths: string[]): Promise<void> {
    const home = resolve(homedir())
    for (const path of paths) {
      const target = resolve(path)
      if (target === sep || target === home) {
        throw new Error(`Refusing to remove ${target}`)
      }
      await rm(target, { recursive: true, force: false })
    }
  },

  async rename(path: string, name: string): Promise<string> {
    validateName(name)
    const target = join(dirname(resolve(path)), name)
    if (await exists(target)) throw new Error(`"${name}" already exists`)
    await fsRename(resolve(path), target)
    return target
  },

  async touch(dir: string, name: string): Promise<string> {
    validateName(name)
    const target = join(resolve(dir), name)
    if (await exists(target)) throw new Error(`"${name}" already exists`)
    await writeFile(target, "", { flag: "wx" })
    return target
  },

  async mkdir(dir: string, name: string): Promise<string> {
    validateName(name)
    const target = join(resolve(dir), name)
    if (await exists(target)) throw new Error(`"${name}" already exists`)
    await fsMkdir(target)
    return target
  },
}

function parseBookmark(line: string): { key: string; path: string } | undefined {
  if (line.length >= 2 && line[1] === ":") return { key: line[0]!, path: line.slice(2) }
  return undefined
}

async function readLines(path: string): Promise<string[]> {
  try {
    const text = await readFile(path, "utf8")
    if (text === "") return []
    const lines = text.split("\n")
    if (lines.at(-1) === "") lines.pop()
    return lines
  } catch (error) {
    if ((error as { code?: string }).code === "ENOENT") return []
    throw error
  }
}

async function writeLines(path: string, lines: string[]): Promise<void> {
  const directory = dirname(resolve(path))
  const temporary = join(directory, `.${basename(path)}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`)
  await writeFile(temporary, lines.length === 0 ? "" : lines.join("\n") + "\n", { mode: 0o600 })
  await fsRename(temporary, path)
}

export function bookmarkFile(path: string): Bookmarks {
  return {
    async get(key: string): Promise<string | undefined> {
      let found: string | undefined
      for (const line of await readLines(path)) {
        const mark = parseBookmark(line)
        if (mark?.key === key) found = mark.path
      }
      return found
    },
    async set(key: string, value: string): Promise<void> {
      const lines = (await readLines(path)).filter((line) => parseBookmark(line)?.key !== key)
      lines.push(`${key}:${value}`)
      await writeLines(path, lines)
    },
    async unset(key: string): Promise<void> {
      const lines = (await readLines(path)).filter((line) => parseBookmark(line)?.key !== key)
      await writeLines(path, lines)
    },
  }
}
