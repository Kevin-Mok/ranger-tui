import { createCliRenderer, type CliRenderer } from "@opentui/core"
import { createRoot } from "@opentui/react"
import { mkdir } from "node:fs/promises"
import { dirname, join } from "node:path"
import { createInterface } from "node:readline"
import { App } from "./ui/app.tsx"
import { expand, parseCommand } from "./command.ts"
import { loadConfig } from "./config.ts"
import { arrange, bookmarkFile, listDir, ops } from "./files.ts"
import { loadPreview } from "./preview.ts"
import type { Deps } from "./types.ts"

function has(flags: string, letter: string): boolean {
  return flags.includes(letter)
}

function detached(argv: string[], cwd: string): void {
  const child = Bun.spawn({ cmd: ["setsid", "-f", ...argv], cwd, stdin: "ignore", stdout: "ignore", stderr: "ignore" })
  child.unref()
}

async function waitEnter(): Promise<void> {
  const input = createInterface({ input: process.stdin, output: process.stderr })
  await new Promise<void>((done) => input.question("Press Enter to continue", () => done()))
  input.close()
}

async function suspended<T>(renderer: CliRenderer, run: () => Promise<T>): Promise<T> {
  await renderer.suspend()
  try {
    return await run()
  } finally {
    await renderer.resume()
  }
}

export async function runTui(opts: { cwd: string; select?: string; confdir: string; datadir: string }): Promise<void> {
  const config = await loadConfig(opts.confdir)
  await mkdir(opts.datadir, { recursive: true })
  const renderer = await createCliRenderer({ exitOnCtrlC: false, useKittyKeyboard: {}, useMouse: true })
  const deps: Deps = {
    list: listDir,
    preview: loadPreview,
    ops,
    bookmarks: bookmarkFile(join(opts.datadir, "bookmarks")),
    async shell(line, cwd, shellFlags) {
      if (has(shellFlags, "f")) {
        detached(["/bin/sh", "-c", line], cwd)
        return 0
      }
      return suspended(renderer, async () => {
        const pager = process.env.PAGER || "less -R"
        const argv = has(shellFlags, "p")
          ? ["/bin/sh", "-c", `(${line}\n) | ${pager}`]
          : ["/bin/sh", "-c", line]
        const stdio = has(shellFlags, "s") ? "ignore" : "inherit"
        const child = Bun.spawn({ cmd: argv, cwd, stdio: ["inherit", stdio, stdio] })
        const code = await child.exited
        if (has(shellFlags, "w")) await waitEnter()
        return code
      })
    },
    async open(path, app, openFlags = "") {
      const cwd = dirname(path)
      if (has(openFlags, "f")) {
        detached(app ? [app, path] : ["rifle", path], cwd)
        return 0
      }
      return suspended(renderer, async () => {
        const child = Bun.spawn({
          cmd: app ? [app, path] : ["rifle", path],
          cwd,
          stdio: ["inherit", "inherit", "inherit"],
        })
        return await child.exited
      })
    },
    async edit(path) {
      const editor = (process.env.VISUAL || process.env.EDITOR || "nvim").split(/\s+/).filter(Boolean)
      return suspended(renderer, async () => {
        const child = Bun.spawn({ cmd: [...editor, path], cwd: dirname(path), stdio: ["inherit", "inherit", "inherit"] })
        return await child.exited
      })
    },
    async pick(cwd) {
      return suspended(renderer, async () => {
        const list = Bun.spawn({ cmd: ["fd", "--no-ignore", "."], cwd, stdout: "pipe", stderr: "ignore" })
        const choose = Bun.spawn({
          cmd: ["fzf", "+m", "-e"],
          cwd,
          stdin: list.stdout,
          stdout: "pipe",
          stderr: "inherit",
        })
        const code = await choose.exited
        await list.exited
        if (code !== 0) return undefined
        const picked = (await new Response(choose.stdout).text()).split("\n").filter(Boolean)[0]
        return picked === undefined ? undefined : picked
      })
    },
    yank: (text) => renderer.copyToClipboardOSC52(text),
    setMouse: (on) => {
      renderer.useMouse = on
    },
    reloadConfig: () => loadConfig(opts.confdir),
  }

  let closed = false
  const quit = () => {
    if (closed) return
    closed = true
    renderer.destroy()
  }

  try {
    createRoot(renderer).render(
      <App
        deps={deps}
        config={config}
        cwd={opts.cwd}
        select={opts.select}
        arrange={arrange}
        parse={parseCommand}
        expand={expand}
        onQuit={quit}
      />,
    )
    await renderer.closed
  } catch (error) {
    renderer.destroy()
    throw error
  }
}
