# Interface: three parallel tasks

Replaces card C2 in `ranger-tui-v1.md`, whose single worker ran for an hour without writing code. The
C2 "Rules" there still define behaviour. The contracts are committed stubs in `src/ui/`. Keep every
exported name and signature.

| Task | Branch | Files you own |
|---|---|---|
| `app-logic` | `ui/app-logic` | `src/ui/controller.ts`, `test/controller.test.ts` |
| `browser-panes` | `ui/browser-panes` | `src/ui/pane.tsx`, `src/ui/preview-pane.tsx`, `test/pane.test.tsx` |
| `app-shell` | `ui/app-shell` | `src/ui/app.tsx`, `test/app-shell.test.tsx` |

`test/app.test.tsx` is the joint acceptance test. Nobody edits it. It passes only after all three
merge, so do not run it as your done-check.

## Facts already proven on OpenTUI 0.9.19 (do not research these again)

- Components: `<box> <text> <span> <b> <input> <scrollbox> <markdown> <image>`.
- `<box onMouseDown={(e) => ...}>` gives `e.x`, `e.y`, `e.button` (0 is left).
  `onMouseScroll={(e) => ...}` gives `e.scroll.direction` (`"up"` or `"down"`) and `e.scroll.delta`.
- `<image source={pathOrBytes} onError={(e) => ...} style={{ width, height }} />` picks kitty or blocks.
- `<markdown content={text} syntaxStyle={style} />`, with
  `SyntaxStyle.fromStyles({ default: { fg }, "markup.heading": { fg, bold: true } }, renderer.nativeScene)`
  inside `useMemo`; `renderer` comes from `useRenderer()`. Styles first, owner second.
- Colours: `RGBA.fromIndex(n)`, `RGBA.fromInts(r, g, b)`, `RGBA.defaultForeground()`; see `src/theme.ts`.
- Text attributes: `createTextAttributes({ bold, dim, italic, underline, inverse })` from
  `@opentui/core`, passed as `attributes`.
- `useKeyboard((key) => ...)` runs before a focused input; `key.preventDefault()` keeps the key from it.
- `useTerminalDimensions()` returns `{ width, height }`.
- Tests: `testRender` from `@opentui/react/test-utils`; mount and press inside `act()`, call
  `renderer.destroy()` outside it. Pattern: `~/.claude/skills/tui/assets/starter/app.test.tsx`.

## Task app-logic

- **Goal:** all behaviour, with no OpenTUI or React import. Use `src/state.ts` for state changes.
- **Rules:**
  1. `start()` lists cwd and its parent, then previews the current entry. After each directory
     change, list the new directory and its parent. Drop a listing result only if a newer listing of
     the same directory has started. A listing error goes to `message`.
  2. Preview: when the current path changes, abort the old request, set `loading: true` with
     `value: { kind: "none" }`, wait 80 ms, then call `deps.preview`. Ignore late results. An error
     becomes `{ kind: "info", text: message }`. Do not restart it when the path, size and mtime are
     unchanged. Restart when a preview setting changes.
  3. `key(token)` in browse mode goes to `config.keys.press`; `pending` shows `typed`. A match runs
     `parse(line)` with the count. `<c-c>` is `abort` in every mode. Expand `cd` paths with `expand`
     off: replace `%f` and `%d` by the raw path, `~` by the home directory, and resolve relative paths
     from cwd; with `resolve: true` use `realpath`. Check that the target is a directory first.
  4. `move` with `dx: 1` on a file calls `deps.open`. `open-with`, `edit`, `fzf` and `shell` use
     `deps`; `shell` passes `expand(line, { current, selected: targets, dir })`. Exit code not 0 sets
     `Exited with <n>`. `fzf` returns a path relative to cwd; go to its directory and select it.
     Afterwards reload the affected directories.
  5. `console` enters console mode with the cursor at the end. `rename-prompt` enters it with
     `rename <name>`: cursor after `rename ` for `start`, before the extension for `stem`, at the end
     for `end`. `input` updates the filter live when the text starts with `filter `. `submit` leaves the
     mode, stores history and runs `parse(text)`; also accept `delete`. `<esc>` leaves and restores the
     old filter. `<up>` and `<down>` recall history by setting `text`.
  6. `delete` enters confirm mode with title `Permanently delete "<name>"?` or
     `Permanently delete <n> items?`. `paste` with overwrite asks `Replace "<name>"?` or
     `Replace <n> items?` only when targets exist in cwd. The targets are fixed when the question
     opens. Only `y` confirms; any other key cancels. `names` holds at most five.
  7. File operations set `busy`. A second one while busy only sets `message`. Afterwards reload cwd and
     the source directories, clear marks for moved or deleted files, and select the first result. A
     finished cut empties the buffer. Errors go to `message`; reload anyway.
  8. `bookmark`: `enter` goes there, or sets `No bookmark <key>`; `set` stores cwd. `yank` puts the
     path, directory or name on the clipboard and says so. `reload-config` replaces keys and settings.
     `set` of `mouse` also calls `deps.setMouse`. `reset` clears marks, buffer, filter and message, and
     reloads. `help` toggles help mode; `<esc>` and `q` leave it. `unsupported` sets
     `Not supported yet: <line>`. `chain` runs in order.
  9. `quit` closes the tab when several are open, otherwise calls `onQuit`; `all: true` always quits.
     While busy, both set `A file operation is still running` instead.
  10. Every 2 seconds, in browse mode and not busy, list cwd again. `stop()` clears timers and aborts
      the preview. No promise rejection may escape.
- **Tests:** one per rule, with fake `Deps`; use real files in `mkdtemp` for rules 6 and 7.
- **Done-check:** `bun test test/controller.test.ts && bunx tsc --noEmit`
- **Commit:** `feat: add interface logic`

## Task browser-panes

- **Goal:** draw a file list and a preview from props alone.
- **Rules:**
  1. `Pane` renders only the rows that fit, with the cursor at least 3 rows from the edge when the
     list is longer. Each row is exactly `columns` wide: mark `*` or a space, icon, space, name, then
     the size on the right when `showSize`. Directories show no size. Cut long names with `…`,
     measuring by `Bun.stringWidth`.
  2. Icons, as escapes in code: directory `\uf07b`, file `\uf15b`, image `\uf1c5`, pdf `\uf1c1`, archive
     `\uf1c6`, code `\uf1c9`, text `\uf15c`. A link name ends with `@`.
  3. The cursor row is inverse. Cut rows are dim. Directories use the theme accent and bold.
  4. `safeName` replaces control characters (0x00-0x1f, 0x7f-0x9f) with `\ufffd`.
  5. `formatSize`: `0 B`, `999 B`, `1.0 K`, `56 K`, `8.9 M`, using 1024, one decimal below 10.
  6. A left click calls `onSelect` with that row's entry. The wheel calls `onScroll` with +3 or -3.
  7. `PreviewPane`: `loading` shows `Loading...`. `dir` uses `Pane` with
     `arrange(entries, settings, "")`. `text` draws only the visible lines, clipped to `columns`, with
     span colours. `markdown` is in a `<scrollbox>`. `image` fills the pane, and `onError` shows
     `Cannot show this image`. `info` is plain text. `none` is empty.
  8. The wheel scrolls text by 3 lines, clamped. The offset returns to 0 when `path` changes.
  9. Colours come only from `src/theme.ts`, palette slots and span RGB. No hex literals.
- **Done-check:** `bun test test/pane.test.tsx && bunx tsc --noEmit`
- **Commit:** `feat: add file and preview panes`

## Task app-shell

- **Goal:** connect a `Controller` to the screen: layout, header, footer, console, confirm and help.
- **Rules:**
  1. Create the controller once per mount, call `start()` in an effect and `stop()` on cleanup, and read
     it with `useSyncExternalStore(controller.subscribe, controller.getView)`.
  2. `useKeyboard` sends `keyToken(key)` to `controller.key`. In console mode send only `<esc>`,
     `<up>`, `<down>` and `<c-c>`, and prevent their default; everything else belongs to the input.
     Prevent the default of the key that opens the console.
  3. Header, one row: tabs as ` 1 name ` when there are two or more, the active one inverse, then the
     path in parts. Clicking a part calls `goto`. Shorten from the left with `…` when too long.
  4. Body: at 100+ columns parent, current and preview panes by `settings.columnRatios`; at 60-99
     current and preview; below 60 current only. Below 40x10 show only `Need 40x10`. Panes touch,
     without borders. Call `setPage` with the body height. Use `visible`, `current` and `targets`.
  5. Footer, one row. Browse: `message` if set, else permissions like `-rw-r--r--`, size and date
     `YYYY-MM-DD HH:MM`; on the right pending keys, `<n> marked`, `<n> copied` or `<n> cut`, and
     `<position>/<total>`. Console: `:` and an `<input>` with that text and cursor position.
     Confirm: the title and `y/n`, with the names in a box above. Help: `esc close`.
  6. Help lists `config.keys.list()` as `key  line` in a `<scrollbox>`, scrollable with `j`, `k` and
     the wheel, plus `<n> keys cannot be reached`.
  7. Colours come from `src/theme.ts`. Names go through `safeName`.
- **Tests:** the other files are stubs in your branch, so use `mock.module` from `bun:test` for
  `../src/ui/controller.ts`, `pane.tsx` and `preview-pane.tsx`. Test each rule against them.
- **Done-check:** `bun test test/app-shell.test.tsx && bunx tsc --noEmit`
- **Commit:** `feat: add interface shell`
