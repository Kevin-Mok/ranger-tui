import { afterEach, expect, mock, test } from "bun:test"
import { testRender } from "@opentui/react/test-utils"
import { act } from "react"
import { DEFAULTS } from "../src/config.ts"
import type { State } from "../src/state.ts"
import type { Deps, Entry, LoadedConfig, Preview, Settings } from "../src/types.ts"

// --- mocked modules -------------------------------------------------------

interface FakeView {
  state: State
  mode:
    | { kind: "browse" }
    | { kind: "console"; text: string; cursor: number }
    | { kind: "confirm"; title: string; names: string[] }
    | { kind: "help" }
  message: string
  pending: string
  busy: boolean
  preview: { path?: string; loading: boolean; value: Preview }
}

let pendingState: State | undefined
let pendingConfig: LoadedConfig | undefined
let controllers: FakeController[] = []
let paneCalls: any[] = []
let previewCalls: any[] = []

const settings: Settings = { ...DEFAULTS, columnRatios: [...DEFAULTS.columnRatios] }

function makeState(cwd: string, entries: Entry[], extra: Partial<State> = {}): State {
  const dirs = extra.dirs ?? new Map([[cwd, entries]])
  const cursor = extra.cursor ?? (entries[0] ? new Map([[cwd, entries[0].path]]) : new Map())
  return {
    tabs: [{ cwd, history: [cwd], at: 0 }],
    tab: 0,
    dirs,
    cursor,
    marked: new Set(),
    buffer: { op: "copy", paths: [] },
    filter: "",
    search: "",
    settings: { ...settings },
    ...extra,
  }
}

function makeView(state: State): FakeView {
  const cwd = state.tabs[state.tab]!.cwd
  return {
    state,
    mode: { kind: "browse" },
    message: "",
    pending: "",
    busy: false,
    preview: { path: state.cursor.get(cwd), loading: false, value: { kind: "none" } },
  }
}

class FakeController {
  props: any
  view: FakeView
  listeners = new Set<() => void>()
  subscribed = 0
  started = 0
  stopped = 0
  pages: number[] = []
  keys: string[] = []
  inputs: string[] = []
  submits: string[] = []
  clicks: string[] = []
  gotos: [string, string | undefined][] = []
  scrolls: number[] = []

  constructor(props: any) {
    this.props = props
    this.view = makeView(pendingState ?? makeState(props.cwd, []))
    pendingState = undefined
    controllers.push(this)
  }

  getView = (): FakeView => this.view

  subscribe = (listener: () => void): (() => void) => {
    this.subscribed++
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  start = (): void => {
    this.started++
  }

  stop = (): void => {
    this.stopped++
  }

  setPage = (rows: number): void => {
    this.pages.push(rows)
  }

  key = (token: string): void => {
    this.keys.push(token)
    if (token === ":") this.set({ mode: { kind: "console", text: "", cursor: 0 } })
  }

  input = (text: string): void => {
    this.inputs.push(text)
  }

  submit = (text: string): void => {
    this.submits.push(text)
  }

  click = (path: string): void => {
    this.clicks.push(path)
  }

  goto = (dir: string, select?: string): void => {
    this.gotos.push([dir, select])
  }

  scroll = (rows: number): void => {
    this.scrolls.push(rows)
  }

  set(next: Partial<FakeView>): void {
    this.view = { ...this.view, ...next }
    for (const listener of this.listeners) listener()
  }
}

mock.module("../src/ui/controller.ts", () => ({ Controller: FakeController }))

mock.module("../src/ui/pane.tsx", () => ({
  formatSize: (bytes: number): string => `${bytes} B`,
  safeName: (name: string): string => name.replace(/[\u0000-\u001f\u007f-\u009f]/g, "\ufffd"),
  Pane: (props: any) => {
    paneCalls.push(props)
    if (props.empty !== undefined && props.entries.length === 0) {
      return (
        <box flexDirection="column" height={props.rows} width={props.columns}>
          <text>{props.empty}</text>
        </box>
      )
    }
    return (
      <box flexDirection="column" height={props.rows} width={props.columns}>
        {props.entries.slice(0, props.rows).map((entry: Entry) => (
          <text key={entry.path} fg={undefined}>{`${props.cursor === entry.path ? ">" : " "}${entry.name}`}</text>
        ))}
      </box>
    )
  },
}))

mock.module("../src/ui/preview-pane.tsx", () => ({
  PreviewPane: (props: any) => {
    previewCalls.push(props)
    return (
      <box height={props.rows} width={props.columns}>
        <text>{`preview ${props.path ?? "none"} ${props.loading ? "loading" : "ready"}`}</text>
      </box>
    )
  },
}))

const { App } = await import("../src/ui/app.tsx")

// --- fixtures -------------------------------------------------------------

const ARRANGE = (entries: Entry[]): Entry[] => entries

function makeEntry(path: string, patch: Partial<Entry> = {}): Entry {
  return {
    name: path.slice(path.lastIndexOf("/") + 1),
    path,
    isDir: false,
    isLink: false,
    broken: false,
    size: 0,
    mode: 0o644,
    mtimeMs: 1_700_000_000_000,
    ctimeMs: 1_700_000_000_000,
    atimeMs: 1_700_000_000_000,
    ...patch,
  }
}

const KEYS = [
  { key: "j", line: "move down" },
  { key: "k", line: "move up" },
  { key: "q", line: "quit" },
]

function makeConfig(keys = KEYS, unreachable: string[] = []): LoadedConfig {
  return {
    settings,
    keys: {
      press: () => ({ state: "none" }),
      reset: () => {},
      list: () => keys,
      unreachable: () => unreachable,
    },
    unsupported: [],
  }
}

const fileOps = {
  copy: async () => [] as string[],
  move: async () => [] as string[],
  remove: async () => {},
  rename: async () => "",
  touch: async () => "",
  mkdir: async () => "",
}

const deps: Deps = {
  list: async () => [],
  preview: async () => ({ kind: "none" }),
  ops: fileOps,
  bookmarks: { get: async () => undefined, set: async () => {}, unset: async () => {} },
  shell: async () => 0,
  open: async () => 0,
  edit: async () => 0,
  pick: async () => undefined,
  yank: () => true,
  setMouse: () => {},
  reloadConfig: async () => makeConfig(),
}

// --- harness --------------------------------------------------------------

let setup: Awaited<ReturnType<typeof testRender>> | undefined

afterEach(() => {
  setup?.renderer.destroy()
  setup = undefined
  controllers = []
  paneCalls = []
  previewCalls = []
  pendingState = undefined
  pendingConfig = undefined
})

async function open(
  state: State,
  options: { width?: number; height?: number; config?: LoadedConfig } = {},
) {
  pendingState = state
  pendingConfig = options.config ?? makeConfig()
  await act(async () => {
    setup = await testRender(
      <App
        deps={deps}
        config={pendingConfig!}
        cwd={state.tabs[state.tab]!.cwd}
        select={state.cursor.get(state.tabs[state.tab]!.cwd)}
        arrange={ARRANGE}
        parse={() => ({ type: "reload" })}
        expand={(text: string) => text}
        onQuit={() => {}}
      />,
      { width: options.width ?? 100, height: options.height ?? 20, useMouse: true },
    )
  })
  const app = setup!
  const frame = async (): Promise<string> => {
    await act(async () => app.renderOnce())
    return app.captureCharFrame()
  }
  const press = async (...keys: string[]): Promise<string> => {
    for (const name of keys) {
      await act(async () => {
        if (name === "escape") app.mockInput.pressEscape()
        else if (name === "enter") app.mockInput.pressEnter()
        else if (name === "up" || name === "down") app.mockInput.pressArrow(name)
        else app.mockInput.pressKey(name)
        if (name === "escape") await Bun.sleep(60)
      })
      await act(async () => app.renderOnce())
    }
    return app.captureCharFrame()
  }
  const click = async (x: number, y: number): Promise<string> => {
    await act(async () => app.mockMouse.click(x, y))
    await act(async () => app.renderOnce())
    return app.captureCharFrame()
  }
  const scroll = async (x: number, y: number, direction: "up" | "down"): Promise<string> => {
    await act(async () => app.mockMouse.scroll(x, y, direction))
    await act(async () => app.renderOnce())
    return app.captureCharFrame()
  }
  const lines = async () => {
    await act(async () => app.renderOnce())
    return app.captureSpans()
  }
  const update = async (next: Partial<FakeView>): Promise<void> => {
    const controller = controllers[controllers.length - 1]!
    await act(async () => {
      controller.set(next)
      app.renderOnce()
    })
  }
  const last = (): FakeController => controllers[controllers.length - 1]!
  await frame()
  return { app, frame, press, click, scroll, lines, update, last }
}

function lineAt(frame: string, index: number): string {
  return frame.split("\n")[index] ?? ""
}

// --- tests ----------------------------------------------------------------

test("mounts one controller, starts it and stops it on cleanup", async () => {
  const state = makeState("/w", [makeEntry("/w/alpha.txt")])
  const h = await open(state)
  const controller = h.last()
  expect(controllers.length).toBe(1)
  expect(controller.started).toBe(1)
  expect(controller.subscribed).toBeGreaterThan(0)
  expect(await h.frame()).toContain("alpha.txt")

  setup!.renderer.destroy()
  setup = undefined
  expect(controller.stopped).toBe(1)
})

test("keys reach the controller, console keys stay out of the input", async () => {
  const state = makeState("/w", [makeEntry("/w/alpha.txt")])
  const h = await open(state)
  const controller = h.last()
  await h.press("j")
  expect(controller.keys).toContain("j")

  await h.press(":")
  expect(controller.keys).toContain(":")
  expect(controller.inputs).not.toContain(":")

  const typed = await h.press("q")
  expect(typed).toContain(":q")
  expect(controller.inputs).toContain("q")
  expect(controller.keys).not.toContain("q")

  await h.press("up")
  expect(controller.keys).toContain("<up>")

  await h.press("escape")
  expect(controller.keys).toContain("<esc>")
})

test("header shows tabs and a clickable path, shortened from the left", async () => {
  const root = "/root"
  const proj = "/root/proj"
  const state = makeState(proj, [makeEntry(`${proj}/alpha.txt`)], {
    tabs: [
      { cwd: proj, history: [proj], at: 0 },
      { cwd: root, history: [root], at: 0 },
    ],
  })
  let h = await open(state)
  const header = await h.frame()
  expect(lineAt(header, 0)).toContain(" 1 proj ")
  expect(lineAt(header, 0)).toContain(" 2 root ")

  const spans = await h.lines()
  const active = spans.lines[0]!.spans.find((span) => span.text.includes("1 proj"))
  expect(active).toBeDefined()
  expect(((active!.attributes ?? 0) & 32) !== 0).toBe(true)

  setup!.renderer.destroy()
  setup = undefined

  h = await open(makeState("/tmp/x/proj", [makeEntry("/tmp/x/proj/alpha.txt")]), { width: 80 })
  const clicked = await h.click(2, 0)
  expect(h.last().gotos.map((call) => call[0])).toContain("/tmp")

  const long = "/alpha/bravo/charlie/delta/echo/foxtrot/golf"
  setup!.renderer.destroy()
  setup = undefined
  h = await open(makeState(long, [makeEntry(`${long}/alpha.txt`)]), { width: 40 })
  const short = lineAt(await h.frame(), 0)
  expect(short).toContain("…/")
  expect(short).toContain("golf")
  expect(short).not.toContain("alpha/")
  expect(clicked).toBeDefined()
})

test("body drops panes with width and asks for room when too small", async () => {
  const cwd = "/w"
  const parent = "/"
  const entries = [
    makeEntry(`${cwd}/alpha.txt`),
    makeEntry(`${cwd}/beta.txt`),
    makeEntry(`${cwd}/gamma.txt`),
  ]
  const dirs = new Map([
    [cwd, [...entries]],
    [parent, [makeEntry(`${parent}other.txt`)]],
  ])
  const state = makeState(cwd, entries, { dirs, cursor: new Map([[cwd, entries[1]!.path]]) })

  let h = await open(state, { width: 100, height: 20 })
  expect(paneCalls.length).toBe(2)
  expect(previewCalls.length).toBe(1)
  expect(paneCalls.reduce((sum, call) => sum + call.columns, 0) + previewCalls[0]!.columns).toBe(100)
  expect(paneCalls.every((call) => call.rows === 18)).toBe(true)
  expect(paneCalls[1]!.cursor).toBe(entries[1]!.path)
  expect(previewCalls[0]!.path).toBe(entries[1]!.path)
  expect(h.last().pages).toContain(18)

  setup!.renderer.destroy()
  setup = undefined
  paneCalls = []
  previewCalls = []
  h = await open(state, { width: 80, height: 20 })
  expect(paneCalls.length).toBe(1)
  expect(previewCalls.length).toBe(1)
  expect(paneCalls[0]!.entries.some((entry: Entry) => entry.path === `${cwd}/gamma.txt`)).toBe(true)
  expect(await h.frame()).not.toContain("other.txt")

  setup!.renderer.destroy()
  setup = undefined
  paneCalls = []
  previewCalls = []
  h = await open(state, { width: 50, height: 20 })
  expect(paneCalls.length).toBe(1)
  expect(previewCalls.length).toBe(0)
  expect(paneCalls[0]!.columns).toBe(50)
  expect((await h.frame())).not.toContain("preview")

  setup!.renderer.destroy()
  setup = undefined
  paneCalls = []
  previewCalls = []
  h = await open(state, { width: 30, height: 8 })
  const small = await h.frame()
  expect(small).toContain("Need 40x10")
  expect(small).not.toContain("alpha.txt")
  expect(paneCalls.length).toBe(0)
  expect(previewCalls.length).toBe(0)
})

test("footer shows details, console, confirm and help modes", async () => {
  const cwd = "/w"
  const entries = [makeEntry(`${cwd}/alpha.txt`, { size: 1536, mode: 0o644 })]
  const h = await open(makeState(cwd, entries))
  const browse = lineAt(await h.frame(), 19)
  expect(browse).toContain("-rw-r--r--")
  expect(browse).toContain("1536 B")
  expect(browse).toMatch(/\d{4}-\d{2}-\d{2} \d{2}:\d{2}/)
  expect(browse).toContain("1/1")
  expect(browse).not.toContain("marked")

  await h.update({
    pending: "d",
    state: { ...makeState(cwd, entries), marked: new Set([`${cwd}/alpha.txt`]), buffer: { op: "cut", paths: [`${cwd}/alpha.txt`] } },
  })
  const pending = lineAt(await h.frame(), 19)
  expect(pending).toContain("pending d")
  expect(pending).toContain("1 marked")
  expect(pending).toContain("1 cut")

  await h.update({ message: "Not supported yet: watch" })
  expect(lineAt(await h.frame(), 19)).toContain("Not supported yet: watch")

  await h.update({
    message: "",
    mode: { kind: "console", text: "quit", cursor: 4 },
  })
  const consoleFooter = lineAt(await h.frame(), 19)
  expect(consoleFooter).toContain(":")
  expect(consoleFooter).toContain("quit")

  await h.update({ mode: { kind: "confirm", title: 'Permanently delete "alpha.txt"?', names: ["alpha.txt", "beta.txt"] } })
  const confirm = await h.frame()
  expect(lineAt(confirm, 19)).toContain('Permanently delete "alpha.txt"? y/n')
  expect(confirm).toContain("alpha.txt")
  expect(confirm).toContain("beta.txt")

  await h.update({ mode: { kind: "help" } })
  expect(lineAt(await h.frame(), 19)).toContain("esc close")
})

test("help lists keys in a scrollbox and scrolls with j, k and the wheel", async () => {
  const keys = Array.from({ length: 30 }, (_, index) => ({ key: `k${index}`, line: `line ${index}` }))
  const state = makeState("/w", [makeEntry("/w/alpha.txt")])
  const h = await open(state, { height: 20, config: makeConfig(keys) })
  await h.update({ mode: { kind: "help" } })
  expect(await h.frame()).toContain("k0  line 0")
  expect(await h.frame()).not.toContain("line 20")

  await h.press("j")
  expect(await h.frame()).toContain("k1  line 1")
  expect(h.last().keys).not.toContain("j")
  await h.press("k")
  expect(await h.frame()).toContain("k0  line 0")

  await h.scroll(10, 4, "down")
  expect(await h.frame()).toContain("k9  line 9")
  await h.scroll(10, 4, "up")
  expect(await h.frame()).toContain("k0  line 0")

  setup!.renderer.destroy()
  setup = undefined
  const short = { ...makeState("/w", [makeEntry("/w/alpha.txt")]) }
  const h2 = await open(short, { config: makeConfig(KEYS, ["x", "y"]) })
  await h2.update({ mode: { kind: "help" } })
  expect(await h2.frame()).toContain("2 keys cannot be reached")
})

test("colours come from the theme and names go through safeName", async () => {
  const source = await Bun.file(new URL("../src/ui/app.tsx", import.meta.url)).text()
  expect(source).not.toMatch(/#[0-9a-fA-F]{3,8}/)

  const h = await open(makeState("/w", [makeEntry("/w/alpha.txt")]), { config: makeConfig() })
  await h.update({ mode: { kind: "confirm", title: "Permanently delete?", names: ["bad\u0001name"] } })
  expect(await h.frame()).toContain("bad\ufffdname")

  setup!.renderer.destroy()
  setup = undefined
  const odd = await open(makeState("/w/bad\u0001dir", [makeEntry("/w/alpha.txt")]))
  expect(lineAt(await odd.frame(), 0)).toContain("bad\ufffddir")
})
