import { afterEach, describe, expect, test } from "bun:test"
import { mkdtemp, readdir, readFile, rm, symlink, writeFile, mkdir as fsMkdir } from "node:fs/promises"
import { homedir, tmpdir } from "node:os"
import { join } from "node:path"
import { arrange, bookmarkFile, listDir, ops } from "../src/files.ts"
import type { Entry, Settings } from "../src/types.ts"

const temps: string[] = []

async function temp(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "ranger-files-"))
  temps.push(dir)
  return dir
}

afterEach(async () => {
  for (const dir of temps.splice(0)) await rm(dir, { recursive: true, force: true })
})

function settings(over: Partial<Settings> = {}): Settings {
  return {
    columnRatios: [1, 2, 3],
    showHidden: false,
    hiddenFilter: /^\./,
    sort: "basename",
    sortReverse: false,
    dirsFirst: true,
    ignoreCase: false,
    previewFiles: true,
    previewDirs: true,
    previewImages: true,
    mouse: true,
    ...over,
  }
}

function entry(name: string, over: Partial<Entry> = {}): Entry {
  return {
    name,
    path: join("/base", name),
    isDir: false,
    isLink: false,
    broken: false,
    size: 0,
    mode: 0o100644,
    mtimeMs: 0,
    ctimeMs: 0,
    atimeMs: 0,
    ...over,
  }
}

describe("listDir (rule 1)", () => {
  test("uses lstat, follows links for entries and reports broken links", async () => {
    const dir = await temp()
    await writeFile(join(dir, "plain.txt"), "hello")
    await fsMkdir(join(dir, "sub"))
    await symlink(join(dir, "sub"), join(dir, "link-dir"))
    await symlink(join(dir, "missing"), join(dir, "broken"))
    await writeFile(join(dir, "-dash"), "dash")
    await writeFile(join(dir, "line\nbreak"), "nl")

    const entries = await listDir(dir)
    const byName = new Map(entries.map((e) => [e.name, e]))

    expect(byName.get("plain.txt")?.isDir).toBe(false)
    expect(byName.get("plain.txt")?.isLink).toBe(false)
    expect(byName.get("plain.txt")?.broken).toBe(false)
    expect(byName.get("plain.txt")?.size).toBe(5)
    expect(byName.get("plain.txt")?.path).toBe(join(dir, "plain.txt"))
    expect(byName.get("sub")?.isDir).toBe(true)

    const link = byName.get("link-dir")
    expect(link?.isLink).toBe(true)
    expect(link?.isDir).toBe(true)
    expect(link?.broken).toBe(false)

    const broken = byName.get("broken")
    expect(broken?.isLink).toBe(true)
    expect(broken?.isDir).toBe(false)
    expect(broken?.broken).toBe(true)

    expect(byName.get("-dash")?.isLink).toBe(false)
    expect(byName.get("line\nbreak")?.size).toBe(2)

    for (const e of entries) {
      expect(e.path.startsWith(dir)).toBe(true)
      expect(typeof e.mode).toBe("number")
      expect(typeof e.mtimeMs).toBe("number")
      expect(typeof e.ctimeMs).toBe("number")
      expect(typeof e.atimeMs).toBe("number")
    }
  })

  test("throws when the directory cannot be read", async () => {
    const dir = await temp()
    await expect(listDir(join(dir, "nope"))).rejects.toThrow()
  })

  test("skips entries that vanished between readdir and lstat", async () => {
    // The contract is defensive: a name that disappeared is not an error.
    const dir = await temp()
    await writeFile(join(dir, "gone"), "x")
    const listing = listDir(dir)
    // Best-effort race: remove while the scan is in flight. Either way the
    // call must resolve, never reject.
    await rm(join(dir, "gone"), { force: true })
    await expect(listing).resolves.toBeInstanceOf(Array)
  })
})

describe("arrange (rule 2)", () => {
  const names = (entries: Entry[]) => entries.map((e) => e.name)

  test("hides dotfiles unless showHidden", () => {
    const entries = [entry(".hidden"), entry("visible")]
    expect(names(arrange(entries, settings(), ""))).toEqual(["visible"])
    expect(names(arrange(entries, settings({ showHidden: true }), ""))).toEqual([".hidden", "visible"])
  })

  test("keeps names containing the filter, case-insensitively", () => {
    const entries = [entry("Alpha.txt"), entry("beta.txt"), entry("BETA.md")]
    expect(names(arrange(entries, settings(), "beta"))).toEqual(["BETA.md", "beta.txt"])
    expect(names(arrange(entries, settings(), ""))).toEqual(["Alpha.txt", "BETA.md", "beta.txt"])
  })

  test("sorts names ascending, honouring ignoreCase", () => {
    const entries = [entry("b"), entry("a"), entry("C")]
    expect(names(arrange(entries, settings(), ""))).toEqual(["C", "a", "b"])
    expect(names(arrange(entries, settings({ ignoreCase: true }), ""))).toEqual(["a", "b", "C"])
  })

  test("natural sort uses a numeric collator", () => {
    const entries = [entry("file10"), entry("file2"), entry("file1")]
    expect(names(arrange(entries, settings({ sort: "natural" }), ""))).toEqual(["file1", "file2", "file10"])
  })

  test("sorts size largest first, ties by name", () => {
    const entries = [entry("small", { size: 1 }), entry("large", { size: 9 }), entry("alsoSmall", { size: 1 })]
    expect(names(arrange(entries, settings({ sort: "size" }), ""))).toEqual(["large", "alsoSmall", "small"])
  })

  test("sorts mtime, ctime and atime newest first", () => {
    const entries = [
      entry("old", { mtimeMs: 10, ctimeMs: 10, atimeMs: 10 }),
      entry("new", { mtimeMs: 20, ctimeMs: 20, atimeMs: 20 }),
    ]
    for (const sort of ["mtime", "ctime", "atime"] as const) {
      expect(names(arrange(entries, settings({ sort }), ""))).toEqual(["new", "old"])
    }
  })

  test("sorts extension ascending, ties by name", () => {
    const entries = [entry("b.txt"), entry("a.md"), entry("c"), entry("a.txt")]
    expect(names(arrange(entries, settings({ sort: "extension" }), ""))).toEqual(["c", "a.md", "a.txt", "b.txt"])
  })

  test("sortReverse flips the order", () => {
    const entries = [entry("a"), entry("b"), entry("c")]
    expect(names(arrange(entries, settings({ sortReverse: true }), ""))).toEqual(["c", "b", "a"])
    const bySize = [entry("small", { size: 1 }), entry("large", { size: 9 })]
    expect(names(arrange(bySize, settings({ sort: "size", sortReverse: true }), ""))).toEqual(["small", "large"])
  })

  test("dirsFirst applies last, even when reversed", () => {
    const entries = [entry("a"), entry("z", { isDir: true }), entry("b")]
    expect(names(arrange(entries, settings(), ""))).toEqual(["z", "a", "b"])
    expect(names(arrange(entries, settings({ sortReverse: true }), ""))).toEqual(["z", "b", "a"])
  })

  test("does not mutate the input array", () => {
    const entries = [entry("b"), entry("a")]
    arrange(entries, settings(), "")
    expect(names(entries)).toEqual(["b", "a"])
  })
})

describe("copy and move (rules 3, 4, 5)", () => {
  test("copies a file with cp -aT and returns the resulting path", async () => {
    const root = await temp()
    const src = join(root, "src")
    const dst = join(root, "dst")
    await fsMkdir(src)
    await fsMkdir(dst)
    await writeFile(join(src, "a.txt"), "content")

    const result = await ops.copy([join(src, "a.txt")], dst, false)
    expect(result).toEqual([join(dst, "a.txt")])
    expect(await readFile(join(dst, "a.txt"), "utf8")).toBe("content")
  })

  test("handles names starting with a dash and names with a newline", async () => {
    const root = await temp()
    const src = join(root, "src")
    const dst = join(root, "dst")
    await fsMkdir(src)
    await fsMkdir(dst)
    await writeFile(join(src, "-dash"), "dash")
    await writeFile(join(src, "line\nbreak"), "nl")

    const result = await ops.copy([join(src, "-dash"), join(src, "line\nbreak")], dst, false)
    expect(result).toEqual([join(dst, "-dash"), join(dst, "line\nbreak")])
    expect(await readFile(join(dst, "-dash"), "utf8")).toBe("dash")
    expect(await readFile(join(dst, "line\nbreak"), "utf8")).toBe("nl")
  })

  test("copies a directory into a target directory", async () => {
    const root = await temp()
    const src = join(root, "src")
    const dst = join(root, "dst")
    await fsMkdir(join(src, "dir", "nested"), { recursive: true })
    await fsMkdir(dst)
    await writeFile(join(src, "dir", "nested", "f"), "x")

    const result = await ops.copy([join(src, "dir")], dst, false)
    expect(result).toEqual([join(dst, "dir")])
    expect(await readFile(join(dst, "dir", "nested", "f"), "utf8")).toBe("x")
  })

  test("without overwrite tries name_, then name_0, name_1", async () => {
    const root = await temp()
    const src = join(root, "src")
    const dst = join(root, "dst")
    await fsMkdir(src)
    await fsMkdir(dst)
    await writeFile(join(src, "a.txt"), "new")
    await writeFile(join(dst, "a.txt"), "old")

    const first = await ops.copy([join(src, "a.txt")], dst, false)
    expect(first).toEqual([join(dst, "a.txt_")])
    const second = await ops.copy([join(src, "a.txt")], dst, false)
    expect(second).toEqual([join(dst, "a.txt_0")])
    const third = await ops.copy([join(src, "a.txt")], dst, false)
    expect(third).toEqual([join(dst, "a.txt_1")])
    expect(await readFile(join(dst, "a.txt"), "utf8")).toBe("old")
  })

  test("overwrite replaces an existing target", async () => {
    const root = await temp()
    const src = join(root, "src")
    const dst = join(root, "dst")
    await fsMkdir(src)
    await fsMkdir(dst)
    await writeFile(join(src, "a.txt"), "new")
    await writeFile(join(dst, "a.txt"), "old")

    const result = await ops.copy([join(src, "a.txt")], dst, true)
    expect(result).toEqual([join(dst, "a.txt")])
    expect(await readFile(join(dst, "a.txt"), "utf8")).toBe("new")
  })

  test("a failing cp throws the command's stderr", async () => {
    const root = await temp()
    const dst = join(root, "dst")
    await fsMkdir(dst)
    await expect(ops.copy([join(root, "missing")], dst, false)).rejects.toThrow(/cannot stat|No such file/)
  })

  test("moves a file with mv -T and returns the resulting path", async () => {
    const root = await temp()
    const src = join(root, "src")
    const dst = join(root, "dst")
    await fsMkdir(src)
    await fsMkdir(dst)
    await writeFile(join(src, "a.txt"), "content")

    const result = await ops.move([join(src, "a.txt")], dst, false)
    expect(result).toEqual([join(dst, "a.txt")])
    expect(await readFile(join(dst, "a.txt"), "utf8")).toBe("content")
    await expect(readFile(join(src, "a.txt"))).rejects.toThrow()
  })

  test("moving a file onto its own path without overwrite is a no-op", async () => {
    const root = await temp()
    await writeFile(join(root, "a.txt"), "content")
    const result = await ops.move([join(root, "a.txt")], root, false)
    expect(result).toEqual([join(root, "a.txt")])
    expect(await readFile(join(root, "a.txt"), "utf8")).toBe("content")
  })

  test("moving onto an existing target without overwrite appends an underscore", async () => {
    const root = await temp()
    const src = join(root, "src")
    const dst = join(root, "dst")
    await fsMkdir(src)
    await fsMkdir(dst)
    await writeFile(join(src, "a.txt"), "new")
    await writeFile(join(dst, "a.txt"), "old")

    const result = await ops.move([join(src, "a.txt")], dst, false)
    expect(result).toEqual([join(dst, "a.txt_")])
    expect(await readFile(join(dst, "a.txt"), "utf8")).toBe("old")
    expect(await readFile(join(dst, "a.txt_"), "utf8")).toBe("new")
  })

  test("copies a directory into its own parent without overwrite as name_, then name_0", async () => {
    const root = await temp()
    const d = join(root, "d")
    await fsMkdir(d)
    await writeFile(join(d, "f"), "x")

    const first = await ops.copy([d], root, false)
    expect(first).toEqual([join(root, "d_")])
    expect(await readFile(join(root, "d_", "f"), "utf8")).toBe("x")
    expect(await readdir(d)).toEqual(["f"])

    const second = await ops.copy([d], root, false)
    expect(second).toEqual([join(root, "d_0")])
    expect(await readFile(join(root, "d_0", "f"), "utf8")).toBe("x")
    expect(await readdir(d)).toEqual(["f"])
  })

  test("moving a directory into its own parent without overwrite is a no-op", async () => {
    const root = await temp()
    const d = join(root, "d")
    await fsMkdir(d)
    await writeFile(join(d, "f"), "x")

    const result = await ops.move([d], root, false)
    expect(result).toEqual([d])
    expect(await readFile(join(d, "f"), "utf8")).toBe("x")
    expect(await readdir(root)).toEqual(["d"])
  })

  test("overwriting a directory onto its own path is an error", async () => {
    const root = await temp()
    const d = join(root, "d")
    await fsMkdir(d)
    await writeFile(join(d, "f"), "x")

    await expect(ops.copy([d], root, true)).rejects.toThrow(`"d" is already here`)
    await expect(ops.move([d], root, true)).rejects.toThrow(`"d" is already here`)
    expect(await readdir(d)).toEqual(["f"])
    expect(await readdir(root)).toEqual(["d"])
  })

  test("refuses to copy or move a directory into a directory inside it", async () => {
    const root = await temp()
    const self = join(root, "self")
    await fsMkdir(join(self, "inner"), { recursive: true })

    await expect(ops.copy([self], join(self, "inner"), false)).rejects.toThrow(`Cannot copy "self" into itself`)
    await expect(ops.move([self], join(self, "inner"), false)).rejects.toThrow(`Cannot move "self" into itself`)
    expect(await readdir(self)).toEqual(["inner"])
    expect(await readdir(join(self, "inner"))).toEqual([])
  })

  test("refuses a symlinked destination that lies inside the source", async () => {
    const root = await temp()
    const self = join(root, "self")
    await fsMkdir(join(self, "inner"), { recursive: true })
    const inside = join(root, "inside")
    const itself = join(root, "itself")
    await symlink(join(self, "inner"), inside)
    await symlink(self, itself)

    await expect(ops.copy([self], inside, false)).rejects.toThrow(`Cannot copy "self" into itself`)
    await expect(ops.move([self], inside, false)).rejects.toThrow(`Cannot move "self" into itself`)
    await expect(ops.copy([self], itself, false)).rejects.toThrow(`Cannot copy "self" into itself`)
    await expect(ops.move([self], itself, false)).rejects.toThrow(`Cannot move "self" into itself`)
    expect(await readdir(self)).toEqual(["inner"])
    expect(await readdir(join(self, "inner"))).toEqual([])
  })

  test("overwrite onto the source itself is an error", async () => {
    const root = await temp()
    await writeFile(join(root, "a.txt"), "content")
    await expect(ops.copy([join(root, "a.txt")], root, true)).rejects.toThrow(`"a.txt" is already here`)
    await expect(ops.move([join(root, "a.txt")], root, true)).rejects.toThrow(`"a.txt" is already here`)
  })
})

describe("remove (rule 6)", () => {
  test("removes files and directories recursively", async () => {
    const root = await temp()
    await writeFile(join(root, "file"), "x")
    await fsMkdir(join(root, "tree", "deep"), { recursive: true })
    await writeFile(join(root, "tree", "deep", "x"), "y")

    await ops.remove([join(root, "file"), join(root, "tree")])
    expect(await readdir(root)).toEqual([])
  })

  test("removes a symlink, never its target", async () => {
    const root = await temp()
    const target = join(root, "target")
    await fsMkdir(target)
    await writeFile(join(target, "keep"), "y")
    await symlink(target, join(root, "link"))

    await ops.remove([join(root, "link")])
    expect(await readdir(target)).toEqual(["keep"])
    expect((await readdir(root)).sort()).toEqual(["target"])
  })

  test("refuses the root and the home directory", async () => {
    await expect(ops.remove(["/"])).rejects.toThrow()
    await expect(ops.remove([homedir()])).rejects.toThrow()
  })
})

describe("rename, touch and mkdir (rule 7)", () => {
  test("renames a file and returns the new path", async () => {
    const root = await temp()
    await writeFile(join(root, "old"), "x")
    const result = await ops.rename(join(root, "old"), "new")
    expect(result).toBe(join(root, "new"))
    expect(await readFile(join(root, "new"), "utf8")).toBe("x")
  })

  test("rejects empty names, dot, dotdot and slashes", async () => {
    const root = await temp()
    await writeFile(join(root, "file"), "x")
    for (const bad of ["", ".", "..", "a/b", "a\\/b", "/abs"]) {
      await expect(ops.rename(join(root, "file"), bad)).rejects.toThrow()
      await expect(ops.touch(root, bad)).rejects.toThrow()
      await expect(ops.mkdir(root, bad)).rejects.toThrow()
    }
  })

  test("rejects an existing target", async () => {
    const root = await temp()
    await writeFile(join(root, "file"), "x")
    await writeFile(join(root, "taken"), "y")
    await expect(ops.rename(join(root, "file"), "taken")).rejects.toThrow(`"taken" already exists`)
    await expect(ops.touch(root, "taken")).rejects.toThrow(`"taken" already exists`)
    await expect(ops.mkdir(root, "taken")).rejects.toThrow(`"taken" already exists`)
  })

  test("touch creates an empty file", async () => {
    const root = await temp()
    const result = await ops.touch(root, "new.txt")
    expect(result).toBe(join(root, "new.txt"))
    expect(await readFile(result, "utf8")).toBe("")
  })

  test("mkdir creates a directory", async () => {
    const root = await temp()
    const result = await ops.mkdir(root, "newdir")
    expect(result).toBe(join(root, "newdir"))
    expect((await listDir(root)).some((e) => e.name === "newdir" && e.isDir)).toBe(true)
  })

  test("touch and mkdir accept names with a newline", async () => {
    const root = await temp()
    await expect(ops.touch(root, "line\nbreak")).resolves.toBe(join(root, "line\nbreak"))
    await expect(ops.mkdir(root, "dir\nbreak")).resolves.toBe(join(root, "dir\nbreak"))
  })
})

describe("bookmarks (rule 8)", () => {
  test("reads key:path lines, including a leading apostrophe key and colons in paths", async () => {
    const root = await temp()
    const file = join(root, "bookmarks")
    await writeFile(file, ["m:/music", "':/tmp/q", "p:/tmp/a:b", "garbage", "", "-:/tmp/minus"].join("\n") + "\n")

    const marks = bookmarkFile(file)
    expect(await marks.get("m")).toBe("/music")
    expect(await marks.get("'")).toBe("/tmp/q")
    expect(await marks.get("p")).toBe("/tmp/a:b")
    expect(await marks.get("-")).toBe("/tmp/minus")
    expect(await marks.get("z")).toBeUndefined()
  })

  test("get returns undefined when the file does not exist", async () => {
    const root = await temp()
    const marks = bookmarkFile(join(root, "missing"))
    expect(await marks.get("m")).toBeUndefined()
  })

  test("set adds and replaces a key, preserving unknown lines", async () => {
    const root = await temp()
    const file = join(root, "bookmarks")
    await writeFile(file, "m:/music\ngarbage\n\n")
    const marks = bookmarkFile(file)

    await marks.set("m", "/other")
    await marks.set("n", "/tmp/n")

    expect(await marks.get("m")).toBe("/other")
    expect(await marks.get("n")).toBe("/tmp/n")
    const lines = (await readFile(file, "utf8")).split("\n")
    expect(lines).toContain("garbage")
    expect(lines).toContain("")
    expect(lines.filter((l) => l.startsWith("m:")).length).toBe(1)
  })

  test("unset removes only that key and keeps the file valid", async () => {
    const root = await temp()
    const file = join(root, "bookmarks")
    await writeFile(file, "m:/music\n':/tmp/q\ngarbage\n")
    const marks = bookmarkFile(file)

    await marks.unset("m")
    expect(await marks.get("m")).toBeUndefined()
    expect(await marks.get("'")).toBe("/tmp/q")
    expect(await readFile(file, "utf8")).toContain("garbage")
  })

  test("writes through a temporary file in the same directory", async () => {
    const root = await temp()
    const file = join(root, "bookmarks")
    const marks = bookmarkFile(file)
    await marks.set("m", "/music")
    const names = await readdir(root)
    expect(names).toEqual(["bookmarks"])
    expect(await readFile(file, "utf8")).toBe("m:/music\n")
  })

  test("a line that starts with ':' is keyed by apostrophe, not by colon", async () => {
    const root = await temp()
    const file = join(root, "bookmarks")
    await writeFile(file, "':/tmp/q\n:bad\n")
    const marks = bookmarkFile(file)
    expect(await marks.get("'")).toBe("/tmp/q")
    expect(await marks.get(":")).toBeUndefined()
  })
})
