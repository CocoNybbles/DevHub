/**
 * Startup log: `<data>\startup.log` with a timestamped line per startup step (login check, window,
 * restored agents, first output, SessionStart, transcript read) plus warnings when the main
 * process or the window stops responding. Meant for diagnosing slow or hanging starts on other
 * machines: the user sends the file.
 *
 * Every app start begins a new file; the previous one is kept as `startup.prev.log` (after a hang
 * the user restarts, which must not destroy the evidence). Writing is synchronous so that the
 * last line before a hang is on disk; capped at MAX_BYTES per file.
 */
import { app, powerMonitor } from 'electron'
import { appendFileSync, existsSync, renameSync, writeFileSync } from 'fs'
import { join } from 'path'

const MAX_BYTES = 1024 * 1024
/** Event-loop delay that counts as "blocked" */
const LAG_WARN_MS = 1000
const LAG_INTERVAL_MS = 250

let file: string | null = null
let written = 0
let full = false

/** Starts a new log file (call once, right after the data folder is set). */
export function initStartupLog(): void {
  try {
    const dir = app.getPath('userData')
    file = join(dir, 'startup.log')
    const prev = join(dir, 'startup.prev.log')
    if (existsSync(file)) renameSync(file, prev)
    writeFileSync(file, '')
    logStartup(
      `DevHub ${app.getVersion()} start (pid ${process.pid}, Electron ${process.versions.electron}, ` +
        `${process.platform} ${process.getSystemVersion()}, packaged: ${app.isPackaged})`
    )
  } catch (e) {
    file = null
    console.error('[DevHub] Startup log unavailable:', e)
  }
}

/** Appends a line: local time, ms since the process started, message. */
export function logStartup(message: string): void {
  if (process.env.DEVHUB_DEBUG) console.log('[DevHub] startup', message)
  if (!file || full) return
  const now = new Date()
  const pad = (n: number, w = 2): string => String(n).padStart(w, '0')
  const time =
    `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ` +
    `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}.${pad(now.getMilliseconds(), 3)}`
  const sinceStart = `+${Math.round(performance.now())} ms`.padStart(11)
  let line = `${time} ${sinceStart}  ${message}\n`
  if (written + Buffer.byteLength(line) > MAX_BYTES) {
    line = `${time} ${sinceStart}  (log full, further lines dropped)\n`
    full = true
  }
  try {
    appendFileSync(file, line)
    written += Buffer.byteLength(line)
  } catch {
    file = null
  }
}

/** Duration since `start` (a performance.now() value) for log lines. */
export function since(start: number): string {
  return `${Math.round(performance.now() - start)} ms`
}

/**
 * Logs when the main process event loop was blocked for LAG_WARN_MS or more (a hang in main
 * freezes every IPC call, so the window looks frozen as well).
 */
export function startLagMonitor(): void {
  let last = performance.now()
  // Sleep/hibernation also stops the timer: the wake-up must not look like a long block. The first
  // tick after waking may come before the 'resume' event, so ticks are ignored until it arrived.
  let asleep = false
  powerMonitor.on('suspend', () => {
    asleep = true
    logStartup('system going to sleep')
  })
  powerMonitor.on('resume', () => {
    asleep = false
    last = performance.now()
    logStartup('system resumed')
  })
  setInterval(() => {
    const now = performance.now()
    const lag = now - last - LAG_INTERVAL_MS
    last = now
    if (lag >= LAG_WARN_MS && !asleep)
      logStartup(`WARNING main process was blocked for ${Math.round(lag)} ms`)
  }, LAG_INTERVAL_MS).unref()
}
