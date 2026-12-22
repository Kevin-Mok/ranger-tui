# ranger-tui v1: an OpenTUI file manager that runs your ranger config

## Context

Kevin wants ranger "imported here but better", with a UI like OpenTUI. OpenTUI has no Python
binding, so ranger's curses UI cannot be ported in place. ranger is also GPL-3.0.

**Outcome:** a new repo, `~/coding/ranger-tui` (Bun, TypeScript, OpenTUI React). It opens with
Kevin's existing `rc.conf`, generated shortcuts, bookmarks and `rifle.conf`. It adds rich previews,
live pywal colours and mouse support. ranger stays installed. At the end `r` opens ranger-tui and `ro` opens old ranger.

**Decisions (Kevin, 2026-12-22)**
- New OpenTUI app in its own repo. No ranger code is copied.
- v1 upgrades: rich previews, pywal theme, mouse.
- Fix the broken live ranger preview script first.
- Claude orchestrates; exactly three `opendesign/deepseek-v4.1-flash-eco` (1214 eco) workers build.

## Measured facts

| Fact | Evidence | Effect on the plan |
|---|---|---|
| Live `scope.sh` never runs | `bash -n`: line 99, missing `;;` after `json)`; exit 2 | Card S0 |
| `highlight` is missing, `bat` 0.23.0 is present | `command -v` | Previews use `bat` |
| 1,282 distinct keys, 257 unreachable | ranger's own `KeyMaps` on the live config | Same rule in v1; `--check-config` lists them |
| Kitty is already recoloured by pywal | `apply-pywal-theme` runs `kitty @ set-colors` | Use palette slots; no `colors.json` parser |
| `bat --theme=ansi` emits only SGR 0, 1 and 30-37 on four sample files | `grep` of escape codes | Small ANSI parser |
| `<markdown>`, `<image>`, click and scroll work in `testRender` | Ran on OpenTUI 0.9.19 | No image library |
| Bun is 1.3.6; OpenTUI asks for 1.3.14+ | `torrent-cli` passes 69 tests on 1.3.6 | Stay on 1.3.6 with one dynamic UI import |
| `fs.cp` of a directory into itself segfaults Bun 1.3.6 | Reproduced in scratch | Use coreutils `cp -aT` and `mv -T` |
| Ctrl+H arrives as `backspace` + `\b` without the kitty protocol | Key event dump | Rule in card A1 |
| `rifle` works standalone and reads your `rifle.conf` | `rifle -l` on a PNG, PDF and Markdown file | Reuse `rifle` to open files |

## Prior art

| Repo | Stars | Licence | Borrow | Avoid |
|---|---|---|---|---|
| ranger/ranger | 17k | GPL-3.0 | Behaviour, config format | Any code |
| sxyazi/yazi | 44k | MIT | Async preview, stale-result drop | Rust; cannot read `rc.conf` |
| clarkarch/tfm-tui | 376 | MIT | Mouse and preview ideas | Needs an OpenTUI fork; being rewritten in Rust |
| EA-Wardie/filet, nexuls/rove | 4, 1 | MIT | Virtual list, image fallback ideas | rove's raw kitty escapes; `<image>` does this now |

Terms for search and review: *Miller columns*, *prefix trie*, *latest-wins request guard*.

## Scope

**In v1:** Miller columns, tabs, marks, copy/cut/paste/rename/delete/touch/mkdir, search, live
filter, sort and hidden toggles, bookmarks, console, shell bindings, rifle opening, fzf jump, and:
- **Previews:** `bat` colours, rendered Markdown, inline PNG/JPEG/WebP/GIF, PDF page 1, archive and
  directory listings, `file` output for the rest.
- **Theme:** terminal palette slots only, so a wallpaper change recolours the open app.
- **Mouse:** click selects, click on the selected row opens, wheel scrolls the pane under the
  pointer, header path parts are clickable. On by default although `rc.conf` sets
  `mouse_enabled false`; `zm` toggles it.
- **Layout:** three panes at 100+ columns, two at 60-99, one below 60.

**Not in v1 (ideas for later, ranked):** which-key popup (would expose the 257 hidden keys), trash
and undo, copy progress panel, command palette, bulk rename, visual mode, tags, chmod keys, video
thumbnails. Bindings that need these show `Not supported yet: <command>`.

**Protected:** other sessions have staged and unstaged work in `linux-config`. Commit there only
with explicit paths (`git commit -m ... -- <paths>`). Leave `os`, `subprocess` and `sys` alone.

**Ask Kevin first:** a Bun upgrade or a GitHub remote. Until a remote
exists, `ranger-tui` commits are local only.

## Order of work

| Step | Who | What | Depends on |
|---|---|---|---|
| P | Claude | Track plans and prompt | approval |
| S0 | one 1214 worker | Fix `scope.sh` in `linux-config` | P |
| K0 | Claude | Repo, contracts, stubs, fixture, parity check | P |
| Wave 1 | three workers | A1, B1, C1 in parallel | K0 |
| Wave 2 | same three lanes | A2, B2, C2 in parallel | wave 1 checked and merged |
| I1 | Claude | Merge, drive the real app, README, install link | wave 2 |

| Lane | Worktree, branch | Cards and owned files |
|---|---|---|
| a | `.worktrees/a`, `swarm/a` | A1: `src/config.ts`, `test/config.test.ts`. A2: `src/command.ts`, `src/cli.ts`, `src/tui.tsx`, `test/command.test.ts` |
| b | `.worktrees/b`, `swarm/b` | B1: `src/files.ts`, `test/files.test.ts`. B2: `src/preview.ts`, `src/ansi.ts`, `test/preview.test.ts` |
| c | `.worktrees/c`, `swarm/c` | C1: `src/state.ts`, `test/state.test.ts`. C2: `src/ui/app.tsx`, `src/ui/pane.tsx`, `src/ui/preview-pane.tsx`, `test/app.test.tsx` |

After wave 1, Claude merges to `main`, then rebases each lane onto `main`.

## Step P: track the plan

- [ ] `linux-config`: save card S0 as `plans/fix-ranger-scope-preview.md`; commit
  `docs(plan): add fix-ranger-scope-preview`; fetch, rebase, push.
- [ ] `git init ~/coding/ranger-tui`; save this file as `plans/ranger-tui-v1.md` and the worker
  prompt as `prompts/ranger-tui-card.md`; commit `docs(plan): add ranger-tui-v1`.

## Card S0: ranger previews work again

- **Files:** `dot_config/ranger/executable_scope.sh`, `tests/test_ranger_scope.py`. Nothing else.
- **RED:** a `unittest` that runs `bash <scope.sh> <file> 80 40 <tmp>/cache <image flag>` with
  `TERM=xterm-kitty`. Assert exit 5 and an ESC byte in stdout for a `.json`, `.js`, `.txt` and `.py`
  file with flag `False`; assert exit 7 for a small PNG with flag `True`. Today each exits 2.
- **Steps:** add `;;` before `js)` and before `txt)`. Give both bare `bat` calls
  `--color=always --style=plain --paging=never --`. Replace the two-line `highlight` command with the
  same `bat` call followed by `&& exit 5`. Change no other line.
- **Done-check:** `bash -n dot_config/ranger/executable_scope.sh && python3 -m unittest tests.test_ranger_scope`
  prints `OK`. The same edit gave exit 5 for `.json` and `.md`, and 7 for a PNG, in a dry run.
- **Commit:** `fix(ranger): repair preview script syntax and use bat`
- **Launch:** `handoff-sa plans/fix-ranger-scope-preview.md S0`
- **Claude afterwards:** write `docs/postmortem/2026-12-22-ranger-scope-syntax-error.md`, update the
  postmortem index as `references/postmortems.md` says, run `chezmoi apply ~/.config/ranger/scope.sh`,
  run `bash -n` on the live file, push.

## Step K0: contracts (Claude)

Start from `~/.claude/skills/tui/assets/starter/`: keep `package.json` (name `ranger-tui`, bin
`src/cli.ts`, OpenTUI pinned at 0.9.19), `tsconfig.json` and `theme.ts` (as `src/theme.ts`). Add
`bunfig.toml` with `[test] root = "test"` so worktree tests are not collected. Ignore `node_modules/`
and `.worktrees/`. Commit `bun.lock`. Every function below exists as a stub that throws
`Error("todo")`. Commit `chore: scaffold ranger-tui contracts`.

```ts
// src/types.ts
export interface Entry {
  name: string; path: string            // path is absolute
  isDir: boolean                        // true for a link to a directory
  isLink: boolean; broken: boolean
  size: number; mode: number; mtimeMs: number; ctimeMs: number; atimeMs: number
}
export type SortKey = "basename" | "natural" | "size" | "mtime" | "ctime" | "atime" | "extension"
export interface Settings {
  columnRatios: number[]; showHidden: boolean; hiddenFilter: RegExp
  sort: SortKey; sortReverse: boolean; dirsFirst: boolean; ignoreCase: boolean
  previewFiles: boolean; previewDirs: boolean; previewImages: boolean; mouse: boolean
}
export type Command =
  | { type: "move"; dx: -1 | 0 | 1; dy: number; to?: number; pages: boolean }
  | { type: "cd"; path: string; resolve: boolean }
  | { type: "history"; by: number }
  | { type: "tab-new"; path?: string } | { type: "tab-close" }
  | { type: "tab-move"; by: number } | { type: "tab-open"; n: number }
  | { type: "mark"; all: boolean; value: boolean | "toggle" }
  | { type: "buffer"; op: "copy" | "cut"; mode: "set" | "add" | "remove" | "toggle" }
  | { type: "uncut" } | { type: "paste"; overwrite: boolean } | { type: "delete" }
  | { type: "console"; text: string }
  | { type: "rename"; to: string } | { type: "rename-prompt"; at: "start" | "end" | "stem" }
  | { type: "touch"; name: string } | { type: "mkdir"; name: string }
  | { type: "shell"; line: string; flags: string } | { type: "open-with"; app: string; flags: string }
  | { type: "edit" } | { type: "fzf" }
  | { type: "set"; key: keyof Settings; value: string | "toggle" }
  | { type: "search"; pattern: string } | { type: "search-next"; forward: boolean }
  | { type: "filter"; pattern: string }
  | { type: "bookmark"; op: "enter" | "set" | "unset"; key: string }
  | { type: "yank"; what: "path" | "dir" | "name" }
  | { type: "reload" } | { type: "reload-config" } | { type: "reset" } | { type: "abort" }
  | { type: "help" } | { type: "quit"; all: boolean }
  | { type: "chain"; commands: Command[] }
  | { type: "unsupported"; line: string }
export type Color = number | [number, number, number]        // palette slot 0-255, or RGB
export interface Span { text: string; fg?: Color; bg?: Color; bold?: boolean; dim?: boolean; italic?: boolean; underline?: boolean }
export type Preview =
  | { kind: "dir"; entries: Entry[] } | { kind: "text"; lines: Span[][] }
  | { kind: "markdown"; text: string } | { kind: "image"; source: string | Uint8Array }
  | { kind: "info"; text: string } | { kind: "none" }
export interface FileOps {
  copy(sources: string[], dir: string, overwrite: boolean): Promise<string[]>   // resulting paths
  move(sources: string[], dir: string, overwrite: boolean): Promise<string[]>
  remove(paths: string[]): Promise<void>
  rename(path: string, name: string): Promise<string>
  touch(dir: string, name: string): Promise<string>
  mkdir(dir: string, name: string): Promise<string>
}
export interface Bookmarks { get(key: string): Promise<string | undefined>; set(key: string, path: string): Promise<void>; unset(key: string): Promise<void> }
export interface Deps {
  list(dir: string): Promise<Entry[]>
  preview(entry: Entry, settings: Settings, signal: AbortSignal): Promise<Preview>
  ops: FileOps; bookmarks: Bookmarks
  shell(line: string, cwd: string, flags: string): Promise<number>  // exit code
  open(path: string, app?: string, flags?: string): Promise<number>
  edit(path: string): Promise<number>
  pick(cwd: string): Promise<string | undefined>                    // fzf
  yank(text: string): boolean
  setMouse(on: boolean): void
  reloadConfig(): Promise<LoadedConfig>
}
export interface LoadedConfig { settings: Settings; keys: KeyMapLike; unsupported: { key: string; line: string }[] }
export type KeyResult = { state: "pending"; typed: string } | { state: "none" } | { state: "match"; line: string; count?: number }
export interface KeyMapLike { press(token: string): KeyResult; reset(): void; list(): { key: string; line: string }[]; unreachable(): string[] }
```

- `test/parity.py`: loads `~/.config/ranger/rc.conf` and `key_mappings.conf` with
  `ranger.ext.keybinding_parser.KeyMaps`. It matches lines with `^map\s+(\S+)\s+(.+)` and
  `^copymap\s+(\S+)\s+(.+)` and prints `{"unique": n, "unreachable": [sorted raw keys]}`. Claude has
  already run this logic: 1282 and 257.
- `test/parity.ts`: runs it, compares with `loadConfig` on the same files, prints
  `parity ok: <n> keys, <m> unreachable`, or the differing keys and exit 1.
- `test/fixtures/confdir/{rc.conf,key_mappings.conf}`: a 40-line sample with one prefix collision,
  one `copymap`, one `source`, one `eval`, `"<any>`, and `<C-h>`.
- Create the three worktrees with `git worktree add .worktrees/<lane> -b swarm/<lane>` and run
  `bun install --frozen-lockfile` in each.

## Card A1: read ranger's config

`card=A1 branch=swarm/a`
- **Goal:** `loadConfig` reproduces ranger's key table for Kevin's live files.
- **Contract (`src/config.ts`):**
  `loadConfig(confdir: string): Promise<LoadedConfig>`, `class KeyMap implements KeyMapLike` with
  `bind(keys, line)` and `copy(source, target)`, `tokenize(keys: string): string[]`,
  `keyToken(key: { name: string; sequence: string; ctrl: boolean; shift: boolean; meta: boolean }): string`,
  `const DEFAULTS: Settings`.
- **Rules:**
  1. Read `rc.conf` line by line, in order. Handle `set k v`, `map`, `copymap` and `source <path>`
     (`~` expands; recursion depth limit 5). Ignore `cmap`, `pmap`, `tmap`, their `copy*` forms,
     `alias`, `default_linemode`, comments and blank lines. Other lines, such as `eval`, go to
     `unsupported` with `key: ""`.
     A relative `source` path is resolved from `confdir`.
  2. No `rc.conf`: throw `No ranger config at <path>. Create one with: ranger --copy-config=rc`.
  3. `set` keys: `column_ratios`, `show_hidden`, `hidden_filter`, `sort`, `sort_reverse`,
     `sort_directories_first`, `sort_case_insensitive`, `preview_files`, `preview_directories`,
     `preview_images`. Ignore the rest. `mouse` always starts `true`. An invalid regex or sort name
     keeps the default.
  4. Trie: binding through an existing command replaces it with a branch. Binding a command onto a
     branch replaces the whole branch. `copy` deep-copies the source node, and does nothing when the
     source is missing. `unreachable()` returns the raw keys, sorted by code point, whose node is not
     a command. `list()` returns only reachable keys, once per raw key.
  5. Tokens: a printable character is itself. Special keys are lower case in angle brackets:
     `<space> <cr> <esc> <tab> <s-tab> <backspace> <delete> <insert> <up> <down> <left> <right>
     <home> <end> <pageup> <pagedown> <f1>`-`<f12> <c-x> <a-x>`. `<any>` matches any token except
     `<esc>`, and only when no exact branch matches; `%any` in the line becomes that token.
  6. `keyToken`: name `backspace` with sequence `"\b"` is `<c-h>`; every other `backspace` is
     `<backspace>`. `return` and `enter` are `<cr>`. With ctrl or meta set, use `<c-NAME>` or
     `<a-NAME>`. Otherwise a one-character sequence is the token, so shift+g is `G`.
  7. `press`: leading digits build `count` unless a binding is in progress. `<esc>` while pending
     resets and returns `none`. `match` and `none` reset the state.
- **RED then GREEN:** tests for each rule using the fixture. First failure: `Error: todo`.
- **Done-check:** `bun test test/config.test.ts && bun test/parity.ts && bunx tsc --noEmit` exits 0
  and prints `parity ok`.
- **Commit:** `feat: load ranger settings and key bindings`

## Card B1: file listing and operations

`card=B1 branch=swarm/b`
- **Goal:** list, sort and change files without data loss.
- **Contract (`src/files.ts`):** `listDir(dir): Promise<Entry[]>`,
  `arrange(entries, settings, filter: string): Entry[]`, `ops: FileOps`,
  `bookmarkFile(path: string): Bookmarks`.
- **Rules:**
  1. `listDir` uses `lstat`, then `stat` for links. A failed `stat` gives `broken: true`. An entry
     that vanishes during the scan is skipped. A directory read error is thrown.
  2. `arrange` hides names matching `hiddenFilter` unless `showHidden`, keeps names containing
     `filter` (case-insensitive), then sorts. Times are newest first and size is largest first;
     names ascend; `natural` uses `Intl.Collator` with `numeric: true`. `sortReverse` flips this.
     `dirsFirst` applies last. Ties sort by name.
  3. Copy runs `cp -aT -- src dst`; move runs `mv -T -- src dst`, both through `Bun.spawn` with an
     argument array, never a shell string. A non-zero exit throws the command's stderr.
  4. Before either, reject a destination equal to or inside a source directory:
     `Cannot copy "<name>" into itself`. Never use `fs.cp`.
  5. When the target exists (`lstat`) and `overwrite` is false, use `name_`, then `name_0`, `name_1`.
     Moving a file onto its own path without overwrite is a no-op. With `overwrite` and source equal
     to target, throw `"<name>" is already here`.
  6. `remove` uses `fs.rm` with `recursive: true, force: false`. A link is removed, never its target.
     Refuse `/` and the home directory.
  7. `rename`, `touch` and `mkdir` reject an empty name, `.`, `..`, any `/`, and an existing target
     (`"<name>" already exists`).
  8. Bookmarks keep ranger's `key:path` lines. The key is the first character, so a line that starts
     `':` is key `'`. Writes go to a temporary file in the same directory, then `rename`. Unknown
     lines are preserved.
- **RED then GREEN:** one test per rule in `mkdtemp` directories, including a link to a directory, a
  broken link, a name starting with `-`, a name with a newline, and a copy into itself.
- **Done-check:** `bun test test/files.test.ts && bunx tsc --noEmit` exits 0.
- **Commit:** `feat: add file listing, sorting and operations`

## Card C1: navigation state

`card=C1 branch=swarm/c`
- **Goal:** pure state changes for every command that touches no files.
- **Contract (`src/state.ts`):**

```ts
export interface Tab { cwd: string; history: string[]; at: number }
export interface State {
  tabs: Tab[]; tab: number; dirs: ReadonlyMap<string, Entry[]>; cursor: ReadonlyMap<string, string>
  marked: ReadonlySet<string>; buffer: { op: "copy" | "cut"; paths: string[] }
  filter: string; search: string; settings: Settings
}
export type Arrange = (entries: Entry[], settings: Settings, filter: string) => Entry[]
export function initial(cwd: string, settings: Settings, select?: string): State
export function visible(s: State, arrange: Arrange, dir?: string): Entry[]
export function current(s: State, arrange: Arrange): Entry | undefined
export function targets(s: State, arrange: Arrange): string[]   // marked in cwd, else current
export function loaded(s: State, dir: string, entries: Entry[], arrange: Arrange): State
export function select(s: State, path: string): State
export function apply(s: State, c: Command, ctx: { arrange: Arrange; page: number; count?: number }): State
```

- **Rules:**
  1. The cursor is a path per directory. If that path disappears, select the entry now at its old
     index, or the last one.
  2. `move`: `dy` is multiplied by `count`, and by `page` when `pages`. Clamp at both ends; no wrap.
     `to: 0` is first and `to: -1` is last; with `count`, `to` goes to that 1-based row. `dx: -1`
     goes to the parent and selects the directory just left. `dx: 1` enters a directory; on a file it
     returns the same state object.
  3. `cd` pushes history and drops forward entries. `history` moves within it. Changing directory
     clears `filter` but keeps `marked` and `buffer`.
  4. Closing the last tab returns the same state object. `tab-open n` switches to tab n, or appends a
     tab at the current directory when n is larger than the tab count. `tab-move` switches the active tab and wraps; it never reorders tabs.
  5. `mark` with `all: false` and `"toggle"` also moves down one row. `loaded` drops marks for files
     that no longer exist in that directory.
  6. `buffer` uses `targets`; `set` replaces, and changing `op` also replaces. `uncut` empties it.
  7. `search` is a case-insensitive substring and selects the first match at or after the cursor,
     wrapping. `search-next` goes to the next or previous match, wrapping.
  8. `set` with `"toggle"` flips a boolean. Commands not named here return the same state object.
- **RED then GREEN:** one test per rule with an in-memory `Entry` factory and identity `arrange`.
- **Done-check:** `bun test test/state.test.ts && bunx tsc --noEmit` exits 0.
- **Commit:** `feat: add navigation state`

## Card A2: commands, CLI and terminal wiring

`card=A2 branch=swarm/a`
- **Goal:** ranger command lines become `Command` values, and `ranger-tui [PATH]` starts.
- **Contract (`src/command.ts`):** `parseCommand(line: string): Command`,
  `expand(text: string, ctx: { current?: string; selected: string[]; dir: string }): string`.
- **Mapping:**

| ranger line | Command |
|---|---|
| `move up=1`, `down=0.5 pages=True`, `left=1`, `right=1`, `to=-1` | `move` |
| `cd [-r] P`, `tab_new [P]`, `tab_close`, `tab_move N`, `tab_open N`, `history_go N` | same names |
| `mark_files [all=True] [toggle=True \| val=False]` | `mark` |
| `copy` / `cut` `[mode=add\|remove\|toggle]`, `uncut` | `buffer`, `uncut` |
| `paste [overwrite=True]`, `delete`, `console delete` | `paste`, `delete` |
| `console TEXT` (`%space` becomes a space, `%%` becomes `%`) | `console` |
| `rename X`, `rename_append` | `rename`, `rename-prompt` at `stem` |
| `eval` containing `open_console('rename '` or `open_console("rename ` | `rename-prompt` at `start` if it has `position=7`, else `end` |
| `touch X`, `mkdir X`, `edit`, `fzf_select` | `touch`, `mkdir`, `edit`, `fzf` |
| `shell [-flags] LINE`, `open_with APP [flags]` | `shell`, `open-with` |
| `set show_hidden!`, `set sort=size`, `set sort_reverse=False`, other A1 setting names, `mouse_enabled` | `set` |
| `search X`, `search_next [forward=False]`, `filter X`, `scout -prt X` | `search`, `search-next`, `filter` |
| `enter_bookmark K`, `set_bookmark K`, `unset_bookmark K`, `yank path\|dir\|name` | `bookmark`, `yank` |
| `reload_cwd`, `source ...`, `reset`, `abort`, `help`, `quit`, `quitall` and `!` forms, `exit` | `reload`, `reload-config`, `reset`, `abort`, `help`, `quit` |
| `chain a; b` | `chain`; if any part is unsupported, the whole line is `unsupported` |
| anything else, any other argument, or a line with `%rangerdir` | `unsupported` |

- **`expand`:** `%f` current path, `%s` and `%p` selected paths, `%d` directory, `%%` a percent sign.
  Every path is absolute and single-quoted for `sh`. `%f` without a current file throws
  `No file selected`.
- **`src/cli.ts`** (starts with `#!/usr/bin/env bun`): `[PATH] [--selectfile PATH] [--confdir DIR]
  [--datadir DIR] [--plain | --json] [--check-config] [--help]`. A file path opens its directory with
  that file selected. `--plain` prints one name per line, `--json` prints `Entry[]`; both use
  `arrange`. Without a TTY it acts as `--plain`. `--check-config` prints totals, unreachable keys and
  unsupported bindings, and honours `--json`. A bad option or missing path exits 2 with one line on
  stderr. Load the UI with a single `await import("./tui.tsx")`.
- **`src/tui.tsx`:** `runTui(opts: { cwd: string; select?: string; confdir: string; datadir: string })`.
  It creates the renderer with `exitOnCtrlC: false`, `useKittyKeyboard: {}` and `useMouse: true`, and
  builds `Deps`:
  - `shell`: `await renderer.suspend()`, spawn `["/bin/sh", "-c", line]` in `cwd` with inherited
    stdio, then `renderer.resume()` in `finally`. Flag `p` pipes output to `${PAGER:-less -R}`, `w`
    waits for Enter, `s` discards output, `f` runs detached without suspending.
  - `open`: the same suspend and resume around `["rifle", path]`. With `app`, spawn `[app, path]`
    instead; flag `f` runs it detached without suspending. (`rifle -p` matches labels, not programs.)
  - `edit`: `${VISUAL:-${EDITOR:-nvim}}`. `pick`: `fd --no-ignore . | fzf +m -e` in `cwd`.
  - `yank`: `renderer.copyToClipboardOSC52`.
  - Quit with `renderer.destroy()`, then `await renderer.closed`. Restore the terminal on errors too.
- **RED then GREEN:** a test per table row, quoting tests for names with `'`, spaces, `$()` and a
  leading `-`, and CLI tests through `Bun.spawn` with the fixture `--confdir`.
- **Done-check:** `bun test test/command.test.ts && bunx tsc --noEmit && bun src/cli.ts --check-config | cat`
  exits 0.
- **Commit:** `feat: add command parser and cli`

## Card B2: preview loader

`card=B2 branch=swarm/b`
- **Goal:** `loadPreview` returns the right `Preview` for each file and never hangs.
- **Contract:** `src/preview.ts`:
  `loadPreview(entry: Entry, settings: Settings, signal: AbortSignal): Promise<Preview>`.
  `src/ansi.ts`: `parseAnsi(text: string): Span[][]`.
- **Rules, first match wins:**
  1. Broken link: `info` `Broken link`. Directory: `dir`, or `none` when `previewDirs` is false.
  2. `previewFiles` false: `none`. FIFO, socket or device (check `mode`): `info`; never open it.
     Empty file: `info` `Empty file`.
  3. `.png .jpg .jpeg .webp .gif` up to 50 MB with `previewImages`: `image` with the path.
  4. `.pdf`: `pdftoppm -f 1 -l 1 -singlefile -scale-to 1000 -png <path>`, stdout as `image`.
  5. `.zip .tar .gz .tgz .bz2 .xz .7z .rar`: `bsdtar --list --file <path>`, first 500 lines as text.
  6. `.md` up to 256 KB: `markdown`.
  7. No NUL in the first 8 KB: `bat --color=always --style=plain --paging=never --theme=ansi
     --line-range :500 -- <path>` through `parseAnsi`. Over 2 MB, skip `bat` and show the first 64 KB.
     If `bat` is missing or fails, show the plain text.
  8. Otherwise, or when a tool fails: `file --brief --dereference -- <path>` as `info`.
  - Spawn with argument arrays. Kill the child on abort or after 5 seconds. An abort rejects with
    `signal.reason`.
  - `parseAnsi` supports SGR 0, 1, 2, 3, 4, 22, 23, 24, 30-37, 39, 40-47, 49, 90-97, 38/48;5;n and
    38/48;2;r;g;b. It drops every other escape sequence and control character, and expands tabs to 4.
- **RED then GREEN:** tests for each rule. Generate a 1x1 PNG from base64 and a FIFO with `mkfifo`.
  Test that an OSC 52 sequence in a text file never reaches a span.
- **Done-check:** `bun test test/preview.test.ts && bunx tsc --noEmit` exits 0.
- **Commit:** `feat: add file preview loader`

## Card C2: the interface

`card=C2 branch=swarm/c`
- **Goal:** `App` drives every command with fake `Deps` in tests.
- **Contract (`src/ui/app.tsx`):** `App(props: { deps: Deps; config: LoadedConfig; cwd: string;
  select?: string; arrange: Arrange; parse: (line: string) => Command;
  expand: typeof import("../command.ts").expand; onQuit: () => void })`.
- **State:** use `src/state.ts` for everything it covers. `current` and `targets` already skip hidden
  and filtered files; never read `state.cursor` or `state.marked` to choose files to change. Show the
  marked count as `targets` counts it.
- **Rules:**
  1. Header: tabs when there are two or more, then the path in clickable parts. Footer: permissions,
     size, date, `n/total`, marked count, buffer count and pending keys, or the message.
     The footer shows the keys that work in the current mode.
  2. Panes follow the widths in Scope, using `columnRatios` for three. Below 40x10 show
     `Need 40x10`. Render only rows that fit, with the cursor at least 3 rows from the edge.
  3. Rows: icon, name, size on the right. Escapes for icons: directory `\uf07b`, file `\uf15b`,
     image `\uf1c5`, pdf `\uf1c1`, archive `\uf1c6`, code `\uf1c9`, text `\uf15c`. The cursor row is
     reverse video, marked rows start with `*`, cut rows are dim, links end with `@`. Replace control
     characters in names with `\ufffd`.
  4. All colours come from `src/theme.ts`; never write a hex colour. Build `SyntaxStyle` with
     `SyntaxStyle.fromStyles(styles, renderer.nativeScene)`; the owner is the second argument.
  5. Preview: wait 80 ms after a cursor change, abort the previous request, and ignore late results.
     Show `Loading...` until it arrives, and an error as text. The wheel scrolls it.
  6. The console opens for `:` commands, `/` search and rename. `filter` updates while typing. Enter
     runs `parse`, Escape closes, up/down recall history. Letters go only to the input. Call
     `key.preventDefault()` on the key that opens it.
  7. Delete always asks: `Permanently delete "<name>"? y/n`, or `<n> items` with the first five
     names. Paste with overwrite asks in the same way and names the files it replaces. Only `y`
     confirms.
  8. After a file operation or shell command, reload the affected directories. Paste of a cut buffer
     empties it. A non-zero shell exit shows `Exited with <n>`. Errors go to the footer; the app stays
     open. Ignore a second file operation while one runs.
  9. Also reload the current directory every 2 seconds when idle, without moving the cursor.
  10. Mouse as in Scope. `help` lists `keys.list()` in a scrollable view. `quit` closes a tab when
      several are open, and exits otherwise.
- **RED then GREEN:** tests with `testRender` for each rule, copying the `act()` pattern from
  `~/.claude/skills/tui/assets/starter/app.test.tsx`. Include: a late preview is ignored; `n` at the
  delete prompt calls nothing; typing `q` in the console does not quit; resize to 80 and 50 columns.
- **Done-check:** `bun test test/app.test.tsx && bunx tsc --noEmit` exits 0.
- **Commit:** `feat: add miller column interface`

## Step I1: integrate (Claude)

- [ ] For each card: rerun its done-check, read the diff, reject files outside the owned list. One
  retry with the failure text; after a second failure, stop and report.
- [ ] Merge one lane at a time into `main`; run `bun test && bunx tsc --noEmit && bun test/parity.ts`
  after each.
- [ ] Write `README.md`: usage, supported commands, limits, checks.
- [ ] Drive the real app (see Verification). Fix integration faults with a test first.
- [ ] `ln -s ~/coding/ranger-tui/src/cli.ts ~/.local/bin/ranger-tui` and make `cli.ts` executable.
- [ ] Only after Verification 1-3 pass: in `linux-config/aliases/key_aliases.tmpl` set `r "ranger-tui"` and
  `ro "ranger"` with the `fish-alias` skill, then refresh, commit only those hunks and push.
- [ ] Remove the worktrees and merged branches. Record evidence in the plan and commit.

## Worker prompt

**Target:** 1214 eco in `opencode run`, one fresh process per card.
Expert gap: test against ranger's own parser, not a reading of it. Raw material: live config files
and the installed OpenTUI type files. Methods: prefix trie, temporary directories, frame capture.
Outside judge: `test/parity.ts`, `tsc`, then Claude's rerun.

**Success criteria** and **External context:** each card's done-check, files and contract.

**Optimized prompt**, saved to `prompts/ranger-tui-card.md`:

```prompt
<goal>
Finish card {{card}} from plans/ranger-tui-v1.md on branch {{branch}}. Do no other card.
</goal>

<context>
- plans/ranger-tui-v1.md: read "Measured facts", "Scope" and card {{card}}. The card is the spec.
- src/types.ts: shared contracts. Read-only.
- Files the card names under "Files", "Contract" and the lane table are yours. Other files may be
  stubs that throw "todo"; another worker owns them.
- node_modules/@opentui/core and node_modules/@opentui/react hold the type files for the installed
  version 0.9.19. They are correct when your memory disagrees.
</context>

<workflow>
1. Run `git branch --show-current`. If it is not {{branch}}, stop and report.
2. Write the card's tests. Run them and see them fail because the code is missing.
3. Write the smallest code that passes. Follow every numbered rule.
4. Run the card's done-check. Fix the code, not the test, until it exits 0.
5. Run `git status --short`. Stage only your files by name and commit with the card's subject.
</workflow>

<constraints>
- Edit only your card's files. If a contract is wrong or missing, stop and report the exact problem.
- Add no dependency. Do not push, change branches, or upgrade Bun.
- Write no ranger source code. Reimplement the behaviour from the card.
- Tests write only inside directories from mkdtemp. Never write to ~/.config or ~/.local/share.
- Pass file names to programs as argument arrays. A shell string is allowed only for user `shell`
  commands.
- After three failed attempts at one step, stop and report the last error.
</constraints>

<output_format>
Status: PASS or FAIL
Commit: <hash> <subject>
Files: <changed paths>
Commands: <each command and its exit code>
Risks: <anything untested or unclear, or "none">
</output_format>
```

**Launch**, once per card, three at a time in the background. Values: A1 and A2 use lane `a`, B1 and
B2 use `b`, C1 and C2 use `c`. The first launch also proves this command, which has not been run yet.

```bash
set -o pipefail; card=A1 lane=a
cd ~/coding/ranger-tui/.worktrees/$lane && opencode run -m 'opendesign/deepseek-v4.1-flash-eco' \
  "$(sed "s|{{card}}|$card|g; s|{{branch}}|swarm/$lane|g" prompts/ranger-tui-card.md)" \
  2>&1 | tee ~/.local/state/handoff-sa/ranger-tui-$card.log
```

**Adapter notes:** plain tags and numbered steps, no persona. On a retry, append
`Previous attempt failed: <output>`.
**Eval set:** the six cards; pass means Claude's rerun of the done-check exits 0 and no foreign file
changed. Not run yet.
**Optimization log:** added the parity judge and the "types beat memory" rule; one template instead of
six prompts; rejected extra scope such as which-key and trash.
**Residual risks:** C2 is the largest card. If its worker fails twice, split the console and prompts
(rules 6-7) into a C3.

## Risks and rollback

- **Data loss:** covered by B1 rules 3-7 and C2 rule 7. Delete is permanent, as in ranger today.
- **Images inside tmux or over SSH:** `<image>` falls back to blocks. Check kitty and tmux by hand.
- **Bun 1.3.6 is below OpenTUI's stated minimum:** if the real app crashes, stop and ask about the
  upgrade.
- **Rollback:** set `r` back to `ranger`, then delete the `~/.local/bin/ranger-tui` link; ranger is untouched. For S0, revert its
  commit and run `chezmoi apply ~/.config/ranger/scope.sh`.

## Verification

1. `cd ~/coding/ranger-tui && bun test && bunx tsc --noEmit && bun test/parity.ts`: all pass, and
   `parity ok` matches ranger's own parser.
2. `ranger-tui --check-config | cat`, `ranger-tui ~/Downloads --json | jq length`,
   `NO_COLOR=1 ranger-tui --plain`: exit 0, with no UI.
3. Real app through `tmux -L tui-check` on a scratch directory with `--datadir` in scratch: move,
   enter, go back, mark, copy, paste twice (`name_` appears), rename, delete with `n` then `y`, filter,
   new tab, resize to 80 and 50 columns, open a file in the editor and return, quit. After quitting,
   `stty -a` shows `icanon` and `echo`.
4. By eye in kitty: a PNG, a PDF, Markdown and code previews; then `apply-pywal-theme` on another
   wallpaper while the app is open. Kevin confirms this one.
5. `bash -n ~/.config/ranger/scope.sh` exits 0, and ranger shows an image and coloured code.

## Progress

- [x] P  - [x] S0  - [x] K0  - [x] A1  - [x] B1  - [x] C1  - [ ] A2  - [ ] B2  - [ ] C2  - [ ] I1

Evidence and review notes: added here as each card lands (command, exit code, commit).

- S0: `linux-config` `4bfadfc1`; live script applied; image exits 7. Not yet seen inside ranger.
- A1: `parity ok: 1282 keys, 257 unreachable`.
- B1: one retry. Card rule 4 was wrong: pasting a directory beside itself must create `name_`.
- C1: one retry. Review found marks on hidden files, no cursor in a fresh directory, wrong backward
  search and tab reordering. All four were reproduced with the real `arrange`, then fixed.
- After wave 1: 111 tests pass, `tsc` clean.

### Interface and integration, 2026-12-22

- C2 was stopped after about an hour without screen code and split into three tasks. All three are merged.
- `bun run test`: 251 and 7 pass. `tsc` exits 0. `parity ok: 1282 keys, 257 unreachable`.
- One preview test failed once in five parallel full runs. It is timing under load, not reproduced alone.
- Real app in tmux on a scratch directory: move, copy, paste twice, rename, delete with `n` then `y`, filter, new tab,
  help, editor and back, failed shell command, 80 and 50 columns, image, PDF, the `flc` shortcut and quit. The
  terminal was restored (`icanon`, `echo`).
- `r` opens ranger-tui and `ro` opens ranger (`linux-config` de551219).
- Still to confirm by eye in kitty: sharp images, and recolouring while the app is open.
