// Compares our key table with the one ranger's own parser builds from the live config.
import { homedir } from "node:os"
import { join } from "node:path"
import { loadConfig } from "../src/config.ts"

const run = Bun.spawnSync(["/usr/bin/python3", join(import.meta.dir, "parity.py")])
if (run.exitCode !== 0) throw new Error(run.stderr.toString())
const ranger = JSON.parse(run.stdout.toString()) as { unique: number; unreachable: string[] }
const { keys } = await loadConfig(join(homedir(), ".config/ranger"))
const ours = keys.unreachable()
const missing = ranger.unreachable.filter((key) => !ours.includes(key))
const extra = ours.filter((key) => !ranger.unreachable.includes(key))
const total = keys.list().length + ours.length // list() holds the reachable keys only
if (missing.length || extra.length || total !== ranger.unique) {
  console.error({ missing, extra, total, expected: ranger.unique })
  process.exit(1)
}
console.log(`parity ok: ${total} keys, ${ours.length} unreachable`)
