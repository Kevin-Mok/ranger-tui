import { expect, test } from "bun:test"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { parseAnsi } from "../src/ansi.ts"
import { DEFAULTS } from "../src/config.ts"
import { listDir } from "../src/files.ts"
import { loadPreview } from "../src/preview.ts"

test("8-bit control characters are dropped", () => {
  expect(parseAnsi("a\u009b31mb\u0085c")).toEqual([[{ text: "a31mbc" }]])
})

test("markdown keeps its lines but no control characters", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ranger-tui-"))
  try {
    await writeFile(join(dir, "a.md"), "# Hi\r\n\n\x1b]52;c;eA==\x07- a\tb\n")
    const [entry] = await listDir(dir)
    const preview = await loadPreview(entry!, DEFAULTS, new AbortController().signal)
    expect(preview).toEqual({ kind: "markdown", text: "# Hi\n\n- a    b\n" })
  } finally {
    await rm(dir, { recursive: true })
  }
})
