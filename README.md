# ranger-tui

A terminal file manager that runs your existing ranger config, built with [OpenTUI](https://github.com/anomalyco/opentui).
It reads `~/.config/ranger/rc.conf`, the files it sources, ranger's bookmarks and `rifle.conf`. It contains no ranger code.

## Use

```bash
ranger-tui [PATH]                  # a file path opens its directory with the file selected
ranger-tui --selectfile FILE
ranger-tui --check-config          # keys that cannot be reached or are not supported
ranger-tui DIR --plain             # or --json; also used when there is no terminal
```

- **Previews:** highlighted code, Markdown, images, the first page of a PDF, archives and directories.
- **Mouse:** click selects, a second click opens, the wheel scrolls, and path parts are clickable. `mouse_enabled` in `rc.conf` is ignored; `zm` toggles it.
- **Colours:** terminal palette only, so pywal changes apply to the open app.
- **Layout:** three panes from 100 columns, two from 60, one below that.
- **Delete is permanent**, as in ranger. It asks first, and only `y` confirms.

## Not supported

Visual mode, tags, chmod keys, bulk rename, line modes, and link or append paste. These keys show `Not supported yet`.
`cw` renames only the current file, even when several are marked. The help view keeps the keys from startup after a config reload.

## Needs

Bun, `bat`, `rifle` (part of ranger), `file`, `pdftoppm`, `bsdtar`, `fd` and `fzf`.
Tested on Bun 1.3.6. OpenTUI asks for 1.3.14 or later.

## Check

```bash
bun run test && bun run typecheck
bun test/parity.ts     # compares the key table with ranger's own parser
```
