import { homedir } from "node:os"
import { basename, dirname, isAbsolute, join, resolve } from "node:path"
import { lstatSync } from "node:fs"
import { realpath, stat } from "node:fs/promises"
import * as state from "../state.ts"
import type { Arrange, State } from "../state.ts"
import type { Command, Deps, Entry, LoadedConfig, Preview } from "../types.ts"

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

function parentOf(path: string): string {
  const trimmed = path.length > 1 && path.endsWith("/") ? path.slice(0, -1) : path
  const slash = trimmed.lastIndexOf("/")
  if (slash < 0) return "."
  return slash === 0 ? "/" : trimmed.slice(0, slash)
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function stemLength(name: string): number {
  const dot = name.lastIndexOf(".")
  return dot > 0 ? dot : name.length
}

export class Controller {
  private deps: Deps
  private config: LoadedConfig
  private arrange: Arrange
  private parseLine: (line: string) => Command
  private expandLine: ControllerProps["expand"]
  private onQuit: () => void

  private state: State
  private mode: Mode = { kind: "browse" }
  private message = ""
  private pending = ""
  private busy = false

  private previewPath: string | undefined
  private previewLoading = false
  private previewValue: Preview = { kind: "none" }
  private previewSignature = ""
  private previewAbort: AbortController | undefined
  private previewTimer: ReturnType<typeof setTimeout> | undefined

  private page = 10
  private running = false
  private idleTimer: ReturnType<typeof setInterval> | undefined
  private listTokens = new Map<string, number>()

  private listeners = new Set<() => void>()
  private view: View

  private history: string[] = []
  private historyIndex = 0
  private filterBefore = ""

  private confirmTargets: string[] = []
  private confirmAction: "delete" | "paste" = "delete"
  private confirmDir = ""

  constructor(props: ControllerProps) {
    this.deps = props.deps
    this.config = props.config
    this.arrange = props.arrange
    this.parseLine = props.parse
    this.expandLine = props.expand
    this.onQuit = props.onQuit
    this.state = state.initial(props.cwd, props.config.settings, props.select)
    if (props.select) {
      this.previewPath = props.select
      this.previewLoading = true
    }
    this.view = this.snapshot()
  }

  getView = (): View => this.view

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  start(): void {
    if (this.running) return
    this.running = true
    void this.boot().catch((error: unknown) => {
      this.message = errorText(error)
      this.notify()
    })
    this.idleTimer = setInterval(() => {
      if (this.mode.kind !== "browse" || this.busy) return
      void this.load(this.cwd()).catch(() => {})
    }, 2000)
  }

  stop(): void {
    this.running = false
    if (this.idleTimer) clearInterval(this.idleTimer)
    this.idleTimer = undefined
    this.cancelPreview()
  }

  /** Rows visible in the main pane, for page moves. */
  setPage(rows: number): void {
    this.page = Math.max(1, Math.round(rows))
  }

  /** A key token from keyToken(). Ignored in console mode except <esc>, <up> and <down>. */
  key(token: string): void {
    if (token === "<c-c>") {
      this.abort()
      return
    }
    if (this.mode.kind === "console") {
      this.consoleKey(token)
      return
    }
    if (this.mode.kind === "confirm") {
      this.confirmKey(token)
      return
    }
    if (this.mode.kind === "help") {
      if (token === "<esc>" || token === "q") {
        this.mode = { kind: "browse" }
        this.pending = ""
        this.notify()
      }
      return
    }
    this.browseKey(token)
  }

  /** The console text changed by typing. */
  input(text: string): void {
    if (this.mode.kind !== "console") return
    this.mode = { kind: "console", text, cursor: text.length }
    if (text.startsWith("filter ")) {
      this.apply({ type: "filter", pattern: text.slice(7) })
      return
    }
    this.notify()
  }

  submit(text: string): void {
    if (this.mode.kind !== "console") return
    this.mode = { kind: "browse" }
    this.pending = ""
    if (text.trim() !== "") {
      this.history.push(text)
      this.historyIndex = this.history.length
    }
    this.notify()
    let command: Command
    try {
      command = text.trim() === "delete" ? { type: "delete" } : this.parseLine(text)
    } catch (error) {
      this.message = errorText(error)
      this.notify()
      return
    }
    void this.run(command)
  }

  /** Mouse: select a row, or open it when it is already the current one. */
  click(path: string): void {
    this.message = ""
    const entry = state.current(this.state, this.arrange)
    if (entry?.path === path) {
      const failed = (error: unknown): void => {
        this.message = errorText(error)
        this.notify()
      }
      if (entry.isDir) void this.navigate(entry.path).catch(failed)
      else void this.openPaths([entry.path]).catch(failed)
      return
    }
    this.state = state.select(this.state, path)
    this.notify()
    this.updatePreview()
  }

  /** Go to a directory: header path parts and parent-pane rows. */
  goto(dir: string, select?: string): void {
    void this.navigate(dir, select).catch((error: unknown) => {
      this.message = errorText(error)
      this.notify()
    })
  }

  /** Mouse wheel over the main pane. */
  scroll(rows: number): void {
    if (rows === 0) return
    this.apply({ type: "move", dx: 0, dy: rows, pages: false })
  }

  private snapshot(): View {
    return {
      state: this.state,
      mode: this.mode,
      message: this.message,
      pending: this.pending,
      busy: this.busy,
      preview: { path: this.previewPath, loading: this.previewLoading, value: this.previewValue },
    }
  }

  private notify(): void {
    const next = this.snapshot()
    const old = this.view
    if (
      old.state === next.state && old.mode === next.mode && old.message === next.message &&
      old.pending === next.pending && old.busy === next.busy &&
      old.preview.path === next.preview.path && old.preview.loading === next.preview.loading &&
      old.preview.value === next.preview.value
    ) return
    this.view = next
    for (const listener of this.listeners) listener()
  }

  private cwd(): string {
    return this.state.tabs[this.state.tab]!.cwd
  }

  private async boot(): Promise<void> {
    await this.loadAround(this.cwd())
    this.updatePreview()
  }

  private async loadAround(dir: string): Promise<void> {
    const parent = parentOf(dir)
    if (parent === dir) {
      await this.load(dir)
      return
    }
    await Promise.all([this.load(dir), this.load(parent)])
  }

  private async load(dir: string): Promise<void> {
    const token = (this.listTokens.get(dir) ?? 0) + 1
    this.listTokens.set(dir, token)
    try {
      const entries = await this.deps.list(dir)
      if (this.listTokens.get(dir) !== token) return
      this.state = state.loaded(this.state, dir, entries, this.arrange)
      this.notify()
      this.updatePreview()
    } catch (error) {
      if (this.listTokens.get(dir) !== token) return
      this.message = errorText(error)
      this.notify()
    }
  }

  private previewKey(entry: Entry | undefined): string {
    if (!entry) return ""
    const settings = this.state.settings
    return [entry.path, entry.size, entry.mtimeMs, settings.previewFiles, settings.previewDirs, settings.previewImages].join("|")
  }

  private cancelPreview(): void {
    if (this.previewTimer) clearTimeout(this.previewTimer)
    this.previewTimer = undefined
    if (this.previewAbort) this.previewAbort.abort()
    this.previewAbort = undefined
  }

  private updatePreview(force = false): void {
    const entry = state.current(this.state, this.arrange)
    const key = this.previewKey(entry)
    if (!force && key === this.previewSignature) return
    this.previewSignature = key
    this.cancelPreview()
    if (!entry) {
      this.previewPath = undefined
      this.previewLoading = false
      this.previewValue = { kind: "none" }
      this.notify()
      return
    }
    this.previewPath = entry.path
    this.previewLoading = true
    this.previewValue = { kind: "none" }
    this.notify()
    const controller = new AbortController()
    this.previewAbort = controller
    const settings = this.state.settings
    this.previewTimer = setTimeout(() => {
      this.previewTimer = undefined
      void this.runPreview(entry, settings, controller)
    }, 80)
  }

  private async runPreview(entry: Entry, settings: LoadedConfig["settings"], controller: AbortController): Promise<void> {
    try {
      const value = await this.deps.preview(entry, settings, controller.signal)
      if (controller.signal.aborted || this.previewAbort !== controller) return
      this.previewValue = value
      this.previewLoading = false
      this.notify()
    } catch (error) {
      if (controller.signal.aborted || this.previewAbort !== controller) return
      this.previewValue = { kind: "info", text: errorText(error) }
      this.previewLoading = false
      this.notify()
    }
  }

  private apply(command: Command, count?: number): boolean {
    const before = this.cwd()
    this.state = state.apply(this.state, command, { arrange: this.arrange, page: this.page, count })
    this.notify()
    this.updatePreview()
    return this.cwd() !== before
  }

  private async navigate(dir: string, select?: string): Promise<void> {
    this.state = state.apply(this.state, { type: "cd", path: dir, resolve: false }, {
      arrange: this.arrange, page: this.page, count: 1,
    })
    this.notify()
    await this.loadAround(dir)
    if (select) {
      this.state = state.select(this.state, select)
      this.notify()
      this.updatePreview()
    }
  }

  private abort(): void {
    this.config.keys.reset()
    this.pending = ""
    if (this.mode.kind === "console") {
      this.mode = { kind: "browse" }
      this.apply({ type: "filter", pattern: this.filterBefore })
      return
    }
    this.mode = { kind: "browse" }
    this.confirmTargets = []
    this.notify()
  }

  private browseKey(token: string): void {
    const result = this.config.keys.press(token)
    if (result.state === "pending") {
      this.pending = result.typed
      this.notify()
      return
    }
    this.pending = ""
    if (result.state === "none") {
      this.notify()
      return
    }
    this.message = ""
    this.notify()
    let command: Command
    try {
      command = this.parseLine(result.line)
    } catch (error) {
      this.message = errorText(error)
      this.notify()
      return
    }
    void this.run(command, result.count)
  }

  private consoleKey(token: string): void {
    if (token === "<esc>") {
      this.mode = { kind: "browse" }
      this.pending = ""
      this.apply({ type: "filter", pattern: this.filterBefore })
      return
    }
    if (token === "<up>") {
      this.recall(-1)
      return
    }
    if (token === "<down>") {
      this.recall(1)
      return
    }
  }

  private recall(by: number): void {
    if (this.mode.kind !== "console" || this.history.length === 0) return
    const index = Math.max(0, Math.min(this.history.length, this.historyIndex + by))
    this.historyIndex = index
    const text = index < this.history.length ? this.history[index]! : ""
    this.mode = { kind: "console", text, cursor: text.length }
    this.notify()
  }

  private enterConsole(text: string): void {
    this.filterBefore = this.state.filter
    this.historyIndex = this.history.length
    this.pending = ""
    this.mode = { kind: "console", text, cursor: text.length }
    this.notify()
  }

  private enterRename(at: "start" | "end" | "stem"): void {
    const name = state.current(this.state, this.arrange)?.name ?? ""
    const text = `rename ${name}`
    let cursor = text.length
    if (at === "start") cursor = "rename ".length
    else if (at === "stem") cursor = "rename ".length + stemLength(name)
    this.filterBefore = this.state.filter
    this.historyIndex = this.history.length
    this.pending = ""
    this.mode = { kind: "console", text, cursor }
    this.notify()
  }

  private confirmKey(token: string): void {
    if (this.mode.kind !== "confirm") return
    if (token !== "y") {
      this.mode = { kind: "browse" }
      this.confirmTargets = []
      this.notify()
      return
    }
    const action = this.confirmAction
    const targetsToUse = this.confirmTargets
    const dir = this.confirmDir
    this.mode = { kind: "browse" }
    this.confirmTargets = []
    this.notify()
    if (action === "delete") void this.remove(targetsToUse)
    else void this.paste(true, dir, targetsToUse)
  }

  private async run(command: Command, count?: number): Promise<void> {
    try {
      await this.dispatch(command, count)
    } catch (error) {
      this.message = errorText(error)
      this.notify()
    }
  }

  private async dispatch(command: Command, count?: number): Promise<void> {
    switch (command.type) {
      case "move": {
        if (command.dx === 1) {
          const entry = state.current(this.state, this.arrange)
          if (!entry) return
          if (!entry.isDir) { await this.openPaths([entry.path]); return }
        }
        const changed = this.apply(command, count)
        if (changed) await this.loadAround(this.cwd())
        return
      }
      case "cd": {
        let target: string
        try {
          target = await this.expandCd(command.path, command.resolve)
        } catch (error) {
          this.message = errorText(error)
          this.notify()
          return
        }
        await this.navigate(target)
        return
      }
      case "chain": {
        for (const part of command.commands) await this.dispatch(part, count)
        return
      }
      case "history": {
        const changed = this.apply(command, count)
        if (changed) await this.loadAround(this.cwd())
        return
      }
      case "tab-new":
      case "tab-close":
      case "tab-move":
      case "tab-open": {
        const changed = this.apply(command, count)
        if (changed) await this.loadAround(this.cwd())
        return
      }
      case "set": {
        this.apply(command, count)
        if (command.key === "mouse") this.deps.setMouse(this.state.settings.mouse)
        return
      }
      case "mark":
      case "buffer":
      case "uncut":
      case "search":
      case "search-next":
      case "filter": {
        this.apply(command, count)
        return
      }
      case "reload": {
        await this.loadAround(this.cwd())
        return
      }
      case "reload-config": {
        const loaded = await this.deps.reloadConfig()
        this.config = loaded
        this.state = { ...this.state, settings: loaded.settings }
        this.notify()
        this.updatePreview(true)
        return
      }
      case "reset": {
        this.config.keys.reset()
        this.pending = ""
        this.message = ""
        this.state = {
          ...this.state,
          marked: new Set<string>(),
          buffer: { op: this.state.buffer.op, paths: [] },
          filter: "",
        }
        this.notify()
        await this.loadAround(this.cwd())
        this.updatePreview(true)
        return
      }
      case "bookmark": {
        if (command.op === "enter") {
          const target = await this.deps.bookmarks.get(command.key)
          if (!target) {
            this.message = `No bookmark ${command.key}`
            this.notify()
            return
          }
          await this.navigate(target)
          return
        }
        if (command.op === "set") {
          await this.deps.bookmarks.set(command.key, this.cwd())
          return
        }
        await this.deps.bookmarks.unset(command.key)
        return
      }
      case "yank": {
        const entry = state.current(this.state, this.arrange)
        let text: string
        if (command.what === "dir") text = this.cwd()
        else if (command.what === "path") {
          if (!entry) return
          text = entry.path
        } else {
          if (!entry) return
          text = entry.name
        }
        this.message = this.deps.yank(text) ? `Yanked ${text}` : `Could not yank ${text}`
        this.notify()
        return
      }
      case "help": {
        this.pending = ""
        this.mode = this.mode.kind === "help" ? { kind: "browse" } : { kind: "help" }
        this.notify()
        return
      }
      case "unsupported": {
        this.message = `Not supported yet: ${command.line}`
        this.notify()
        return
      }
      case "quit": {
        if (this.busy) {
          this.message = "A file operation is still running"
          this.notify()
          return
        }
        if (!command.all && this.state.tabs.length > 1) {
          const changed = this.apply({ type: "tab-close" })
          if (changed) await this.loadAround(this.cwd())
          return
        }
        this.onQuit()
        return
      }
      case "abort": {
        this.abort()
        return
      }
      case "console": {
        this.enterConsole(command.text)
        return
      }
      case "rename-prompt": {
        this.enterRename(command.at)
        return
      }
      case "delete": {
        this.askDelete()
        return
      }
      case "paste": {
        await this.askPaste(command.overwrite)
        return
      }
      case "rename": {
        await this.renameTo(command.to)
        return
      }
      case "touch": {
        await this.create(command.name, "touch")
        return
      }
      case "mkdir": {
        await this.create(command.name, "mkdir")
        return
      }
      case "open-with": {
        await this.openPaths(state.targets(this.state, this.arrange), command.app, command.flags)
        return
      }
      case "edit": {
        await this.editPaths(state.targets(this.state, this.arrange))
        return
      }
      case "fzf": {
        const picked = await this.deps.pick(this.cwd())
        if (!picked) return
        const absolute = isAbsolute(picked) ? picked : resolve(this.cwd(), picked)
        await this.navigate(dirname(absolute), absolute)
        return
      }
      case "shell": {
        const entry = state.current(this.state, this.arrange)
        const selected = state.targets(this.state, this.arrange)
        const line = this.expandLine(command.line, {
          current: entry?.path,
          selected,
          dir: this.cwd(),
        })
        const code = await this.deps.shell(line, this.cwd(), command.flags)
        await this.load(this.cwd())
        this.notify()
        this.updatePreview()
        if (code !== 0) {
          this.message = `Exited with ${code}`
          this.notify()
        }
        return
      }
    }
  }

  private guardBusy(): boolean {
    if (!this.busy) return true
    this.message = "A file operation is still running"
    this.notify()
    return false
  }

  private askDelete(): void {
    if (!this.guardBusy()) return
    const list = state.targets(this.state, this.arrange)
    if (list.length === 0) return
    this.openQuestion("delete", list, this.cwd())
  }

  private async askPaste(overwrite: boolean): Promise<void> {
    if (!this.guardBusy()) return
    const paths = [...this.state.buffer.paths]
    if (!overwrite) {
      await this.paste(false, this.cwd(), paths)
      return
    }
    if (paths.length === 0) return
    const collisions: string[] = []
    for (const path of paths) {
      const target = join(this.cwd(), basename(path))
      // lstat, so a broken link counts as something to replace.
      if (lstatSync(target, { throwIfNoEntry: false })) collisions.push(target)
    }
    if (collisions.length === 0) {
      await this.paste(true, this.cwd(), paths)
      return
    }
    this.openQuestion("paste", collisions, this.cwd(), paths)
  }

  private openQuestion(action: "delete" | "paste", list: string[], dir: string, pastePaths?: string[]): void {
    const names = list.slice(0, 5).map((path) => basename(path))
    const title = action === "delete"
      ? list.length === 1 ? `Permanently delete "${names[0]}"?` : `Permanently delete ${list.length} items?`
      : list.length === 1 ? `Overwrite "${names[0]}"?` : `Overwrite ${list.length} items?`
    this.confirmAction = action
    this.confirmTargets = action === "paste" ? (pastePaths ?? list) : list
    this.confirmDir = dir
    this.pending = ""
    this.mode = { kind: "confirm", title, names }
    this.notify()
  }

  private async paste(overwrite: boolean, dir: string, paths = [...this.state.buffer.paths]): Promise<void> {
    if (!this.guardBusy()) return
    if (paths.length === 0) return
    const cut = this.state.buffer.op === "cut"
    await this.fileOperation(
      () => cut ? this.deps.ops.move(paths, dir, overwrite) : this.deps.ops.copy(paths, dir, overwrite),
      paths,
      { clear: cut ? paths : [], emptyCut: cut },
    )
  }

  private async remove(paths: string[]): Promise<void> {
    if (paths.length === 0) return
    await this.fileOperation(async () => {
      await this.deps.ops.remove(paths)
      return []
    }, paths)
  }

  private async renameTo(name: string): Promise<void> {
    if (!this.guardBusy()) return
    const entry = state.current(this.state, this.arrange)
    if (!entry) return
    await this.fileOperation(
      async () => [await this.deps.ops.rename(entry.path, name)],
      [entry.path],
    )
  }

  private async create(name: string, kind: "touch" | "mkdir"): Promise<void> {
    if (!this.guardBusy()) return
    const dir = this.cwd()
    await this.fileOperation(
      async () => [kind === "touch" ? await this.deps.ops.touch(dir, name) : await this.deps.ops.mkdir(dir, name)],
      [],
    )
  }

  private async fileOperation(
    run: () => Promise<string[]>,
    sources: string[],
    options: { clear?: string[]; emptyCut?: boolean } = {},
  ): Promise<void> {
    if (!this.guardBusy()) return
    this.busy = true
    this.message = ""
    this.notify()
    let results: string[] = []
    let failed = false
    try {
      results = await run()
    } catch (error) {
      failed = true
      this.message = errorText(error)
    }
    this.clearMarks(options.clear ?? sources)
    if (options.emptyCut && !failed) {
      this.state = { ...this.state, buffer: { op: this.state.buffer.op, paths: [] } }
    }
    const dirs = new Set<string>([this.cwd()])
    for (const path of [...sources, ...results]) dirs.add(parentOf(path))
    await Promise.all([...dirs].map((dir) => this.load(dir)))
    if (results.length > 0) {
      this.state = state.select(this.state, results[0]!)
      this.notify()
      this.updatePreview()
    }
    this.busy = false
    this.notify()
  }

  private clearMarks(paths: string[]): void {
    if (paths.length === 0 || this.state.marked.size === 0) return
    const marked = new Set(this.state.marked)
    let changed = false
    for (const path of paths) {
      if (marked.delete(path)) changed = true
    }
    if (changed) this.state = { ...this.state, marked }
  }

  private async openPaths(paths: string[], app?: string, flags?: string): Promise<void> {
    if (paths.length === 0) return
    let code = 0
    for (const path of paths) code = await this.deps.open(path, app, flags)
    await this.load(this.cwd())
    this.notify()
    this.updatePreview()
    if (code !== 0) {
      this.message = `Exited with ${code}`
      this.notify()
    }
  }

  private async editPaths(paths: string[]): Promise<void> {
    if (paths.length === 0) return
    let code = 0
    for (const path of paths) code = await this.deps.edit(path)
    await this.load(this.cwd())
    this.notify()
    this.updatePreview()
    if (code !== 0) {
      this.message = `Exited with ${code}`
      this.notify()
    }
  }

  private async expandCd(path: string, resolveLinks: boolean): Promise<string> {
    const entry = state.current(this.state, this.arrange)
    let text = path
      .replaceAll("%f", entry?.path ?? "")
      .replaceAll("%d", this.cwd())
    if (text === "~") text = homedir()
    else if (text.startsWith("~/")) text = join(homedir(), text.slice(2))
    let target = isAbsolute(text) ? text : resolve(this.cwd(), text)
    if (resolveLinks) target = await realpath(target)
    const stats = await stat(target)
    if (!stats.isDirectory()) throw new Error(`Not a directory: ${target}`)
    return target
  }
}
