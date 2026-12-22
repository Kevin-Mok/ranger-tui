import { open, readFile } from "node:fs/promises"
import { extname } from "node:path"
import { parseAnsi } from "./ansi.ts"
import { listDir } from "./files.ts"
import type { Entry, Preview, Settings } from "./types.ts"

const TOOL_TIMEOUT_MS = 5000
const MAX_IMAGE_BYTES = 50 * 1024 * 1024
const MAX_MARKDOWN_BYTES = 256 * 1024
const MAX_BAT_BYTES = 2 * 1024 * 1024
const HEAD_BYTES = 8 * 1024
const PLAIN_BYTES = 64 * 1024
const ARCHIVE_LINES = 500

const IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "webp", "gif"])
const ARCHIVE_EXTENSIONS = new Set(["zip", "tar", "gz", "tgz", "bz2", "xz", "7z", "rar"])

class ToolFailed extends Error {}

const decoder = new TextDecoder()

function decode(bytes: Uint8Array): string {
  return decoder.decode(bytes)
}

function extensionOf(name: string): string {
  return extname(name).slice(1).toLowerCase()
}

function isSpecial(mode: number): boolean {
  switch (mode & 0o170000) {
    case 0o010000: // FIFO
    case 0o020000: // character device
    case 0o060000: // block device
    case 0o140000: // socket
      return true
    default:
      return false
  }
}

function hasNul(bytes: Uint8Array): boolean {
  for (const byte of bytes) if (byte === 0) return true
  return false
}

function textPreview(bytes: Uint8Array): Preview {
  return { kind: "text", lines: parseAnsi(decode(bytes)) }
}

/**
 * Reads the head of a file without loading the rest of it.
 */
async function readHead(path: string, bytes: number): Promise<Uint8Array> {
  const handle = await open(path, "r")
  try {
    const buffer = new Uint8Array(bytes)
    const { bytesRead } = await handle.read(buffer, 0, bytes, 0)
    return buffer.subarray(0, bytesRead)
  } finally {
    await handle.close()
  }
}

/**
 * Runs a tool with an argument array, captures stdout, and kills it on abort
 * or after five seconds.
 */
async function capture(cmd: string[], signal: AbortSignal): Promise<Uint8Array> {
  if (signal.aborted) throw signal.reason
  let proc: Bun.Subprocess<"ignore", "pipe", "pipe">
  try {
    proc = Bun.spawn({
      cmd,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      signal,
      timeout: TOOL_TIMEOUT_MS,
      killSignal: "SIGKILL",
    })
  } catch (error) {
    if (signal.aborted) throw signal.reason
    throw new ToolFailed(`${cmd[0]}: ${error instanceof Error ? error.message : String(error)}`)
  }

  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).arrayBuffer(),
    new Response(proc.stderr).text(),
    proc.exited,
  ])
  if (signal.aborted) throw signal.reason
  if (proc.signalCode === "SIGKILL") throw new ToolFailed(`${cmd[0]}: timed out`)
  if (code !== 0) throw new ToolFailed(stderr.trim() || `${cmd[0]}: exited ${code}`)
  return new Uint8Array(stdout)
}

async function fileInfo(entry: Entry, signal: AbortSignal): Promise<Preview> {
  let text: string
  try {
    const output = await capture(["file", "--brief", "--dereference", "--", entry.path], signal)
    text = decode(output).trim()
  } catch (error) {
    if (signal.aborted) throw signal.reason
    text = "No preview"
  }
  return { kind: "info", text }
}

async function mainPreview(entry: Entry, settings: Settings, signal: AbortSignal): Promise<Preview> {
  const extension = extensionOf(entry.name)

  // Rule 3: images.
  if (settings.previewImages && IMAGE_EXTENSIONS.has(extension) && entry.size <= MAX_IMAGE_BYTES) {
    return { kind: "image", source: entry.path }
  }

  // Rule 4: the first PDF page, rendered by poppler to stdout.
  if (extension === "pdf") {
    const png = await capture(
      ["pdftoppm", "-f", "1", "-l", "1", "-singlefile", "-scale-to", "1000", "-png", entry.path],
      signal,
    )
    return { kind: "image", source: png }
  }

  // Rule 5: archives list their members.
  if (ARCHIVE_EXTENSIONS.has(extension)) {
    const listing = decode(await capture(["bsdtar", "--list", "--file", entry.path], signal))
    const lines = listing.split("\n").slice(0, ARCHIVE_LINES).join("\n")
    return { kind: "text", lines: parseAnsi(lines) }
  }

  // Rule 6: Markdown up to 256 KB is rendered by the UI.
  if (extension === "md" && entry.size <= MAX_MARKDOWN_BYTES) {
    // parseAnsi drops escape sequences, which the Markdown renderer would otherwise receive.
    const raw = (await readFile(entry.path, "utf8")).split("\n")
    const text = raw.map((line) => parseAnsi(line).flat().map((span) => span.text).join("")).join("\n")
    return { kind: "markdown", text }
  }

  // Rule 7: text, detected by the absence of NUL in the first 8 KB.
  const head = await readHead(entry.path, HEAD_BYTES)
  if (signal.aborted) throw signal.reason
  if (!hasNul(head)) {
    if (entry.size > MAX_BAT_BYTES) return textPreview(await readHead(entry.path, PLAIN_BYTES))
    try {
      const output = await capture(
        [
          "bat",
          "--color=always",
          "--style=plain",
          "--paging=never",
          "--theme=ansi",
          "--line-range",
          ":500",
          "--",
          entry.path,
        ],
        signal,
      )
      return textPreview(output)
    } catch (error) {
      if (signal.aborted) throw signal.reason
      if (!(error instanceof ToolFailed)) throw error
      return textPreview(await readFile(entry.path))
    }
  }

  // Rule 8: anything else is described by file.
  return fileInfo(entry, signal)
}

export async function loadPreview(entry: Entry, settings: Settings, signal: AbortSignal): Promise<Preview> {
  if (signal.aborted) throw signal.reason

  // Rule 1: broken links and directories.
  if (entry.broken) return { kind: "info", text: "Broken link" }
  if (entry.isDir) {
    if (!settings.previewDirs) return { kind: "none" }
    const entries = await listDir(entry.path)
    if (signal.aborted) throw signal.reason
    return { kind: "dir", entries }
  }

  // Rule 2: settings and special files. Never open a FIFO, socket or device.
  if (!settings.previewFiles) return { kind: "none" }
  if (isSpecial(entry.mode)) return { kind: "info", text: "Not a regular file" }
  if (entry.size === 0) return { kind: "info", text: "Empty file" }

  try {
    return await mainPreview(entry, settings, signal)
  } catch (error) {
    if (signal.aborted) throw signal.reason
    return fileInfo(entry, signal)
  }
}
