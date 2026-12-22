import { expect, test } from "bun:test"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { parseCommand } from "../src/command.ts"

const cli = join(import.meta.dir, "../src/cli.ts")
const confdir = join(import.meta.dir, "fixtures/confdir")

function run(args: string[], cwd = import.meta.dir) {
  const child = Bun.spawnSync(["bun", cli, "--confdir", confdir, ...args], { cwd, stdin: "ignore" })
  return child.stdout.toString()
}

test("open_with takes ranger's bare flags", () => {
  expect(parseCommand("open_with evince f")).toEqual({ type: "open-with", app: "evince", flags: "f" })
})

test("an empty filter clears it", () => {
  expect(parseCommand("filter ")).toEqual({ type: "filter", pattern: "" })
})

test("--selectfile alone opens the file's directory", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ranger-tui-"))
  try {
    await writeFile(join(dir, "only-here.txt"), "x")
    expect(run(["--plain", "--selectfile", join(dir, "only-here.txt")])).toBe("only-here.txt\n")
  } finally {
    await rm(dir, { recursive: true })
  }
})

test("--check-config names the keys whose command is not supported", () => {
  const report = JSON.parse(run(["--check-config", "--json"]))
  expect(report.unsupported).toContainEqual({ key: '"<any>', line: "tag_toggle tag=%any" })
})

test("bookmarks are shared with ranger by default", () => {
  expect(run(["--help"])).toContain("(default: ~/.local/share/ranger)")
})

test("cw opens an empty rename, as ranger does", () => {
  const line = 'eval fm.execute_console("bulkrename") if fm.thisdir.marked_items else fm.open_console("rename ")'
  expect(parseCommand(line)).toEqual({ type: "console", text: "rename " })
})

test("esc is quiet: change_mode normal only aborts", () => {
  expect(parseCommand("change_mode normal")).toEqual({ type: "abort" })
})
