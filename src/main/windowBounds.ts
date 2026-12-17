/**
 * Main window position/size across restarts: checks whether the saved place still lies on one
 * of the current screens (a monitor may have been unplugged or the resolution changed).
 * Without Electron → testable by script.
 */

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

/** Saved state of the main window (normal bounds = size before maximizing) */
export interface WindowState extends Rect {
  maximized: boolean
}

/** Part of the title bar that must be on a screen so the window can still be grabbed */
const GRAB_HEIGHT = 32
const GRAB_WIDTH = 120

function overlap(a: Rect, b: Rect): Rect | null {
  const x = Math.max(a.x, b.x)
  const y = Math.max(a.y, b.y)
  const right = Math.min(a.x + a.width, b.x + b.width)
  const bottom = Math.min(a.y + a.height, b.y + b.height)
  return right > x && bottom > y ? { x, y, width: right - x, height: bottom - y } : null
}

/**
 * Bounds to open the window with, or null = default size on the primary screen.
 * The window counts as reachable if enough of its title bar lies in a screen's work area; it is
 * then shrunk to that work area if needed and moved inside it.
 */
export function restoreBounds(
  saved: WindowState | undefined,
  workAreas: Rect[],
  min: { width: number; height: number }
): Rect | null {
  if (!saved) return null
  const values = [saved.x, saved.y, saved.width, saved.height]
  if (!values.every((v) => typeof v === 'number' && Number.isFinite(v))) return null
  const titleBar = { x: saved.x, y: saved.y, width: saved.width, height: GRAB_HEIGHT }
  let best: { area: Rect; size: number } | null = null
  for (const area of workAreas) {
    const o = overlap(titleBar, area)
    if (!o || o.width < Math.min(GRAB_WIDTH, saved.width) || o.height < GRAB_HEIGHT / 2) continue
    const size = o.width * o.height
    if (!best || size > best.size) best = { area, size }
  }
  if (!best) return null
  const { area } = best
  const width = Math.round(Math.max(min.width, Math.min(saved.width, area.width)))
  const height = Math.round(Math.max(min.height, Math.min(saved.height, area.height)))
  // Moved inside the work area; a screen smaller than the minimum size keeps the top-left corner
  // (title bar) on it
  const x = Math.round(Math.max(area.x, Math.min(saved.x, area.x + area.width - width)))
  const y = Math.round(Math.max(area.y, Math.min(saved.y, area.y + area.height - height)))
  return { x, y, width, height }
}
