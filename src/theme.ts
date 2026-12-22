import { RGBA } from "@opentui/core"

// Palette slots follow the user's terminal theme; hex values do not.
// OpenTUI does not read NO_COLOR, so every colour has to pass through here.
export function makeTheme(noColor = Boolean(process.env.NO_COLOR)) {
  const fg = RGBA.defaultForeground()
  const slot = (index: number) => (noColor ? fg : RGBA.fromIndex(index))
  return { fg, dim: slot(8), accent: slot(6), ok: slot(2), error: slot(1), clear: "transparent" }
}
