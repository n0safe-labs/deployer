import { c } from './colors'

/**
 * One repainting progress line, shaped like `bun check` and the ESLint
 * `file-progress` plugin:
 *
 *   @deployer/ui =========----------- 42 / 96 files [dev] [types]
 *
 * This is the ONE implementation. It used to exist twice — in `pkg-build` and in
 * the ESLint progress plugin — which is how the glyph fix below reached one copy
 * and not the other. Two consumers of identical rendering logic is exactly the
 * case a shared module exists for.
 *
 * What is shared: the bar, the spinner, the width budget, the redraw protocol,
 * where output may be repainted, and the glyph encoding. What is NOT shared: the
 * COUNT. Only the caller knows what its units are (modules loaded, files linted,
 * declarations emitted), so the denominator and the detail text stay theirs.
 *
 * ── WHY THE GLYPHS ARE CODE POINTS, NOT LITERALS ────────────────────────────
 * `bun build` stamps its output with the `@bun` marker, and under that marker bun
 * 1.4.4 mis-decodes non-ASCII string literals: a literal bar glyph in the bundle
 * prints its UTF-8 bytes as latin1 (`━` became `c3 a2 c2 94 c2 81`). Measured
 * with a two-line file: the literal is corrupted, the same source run from `src/`
 * (no marker) is correct, so the corruption is in the emitted bundle — not the
 * terminal, turbo or the locale.
 *
 * A `'\u2501'` escape does NOT fix it either: the bundler re-emits the escape as
 * a literal character (verified in `pkg-build`'s `dist/cjs/main.js`). Building
 * the strings with `String.fromCharCode` is the only form that keeps a consumer's
 * bundle ASCII, which is why it lives here rather than in each caller.
 */

/** Bar cells. Matches `bun check`, which does not widen with the terminal. */
const BAR_WIDTH = 24

/** `bun check`'s spinner, as braille code points (see the glyph note above). */
const SPINNER = [
    0x280b, 0x2819, 0x2839, 0x2838, 0x283c, 0x2834, 0x2826, 0x2827, 0x2807,
    0x280f,
].map((code) => String.fromCharCode(code))

const SPINNER_FIRST = SPINNER[0] ?? '|'

/** Bar cell U+2501. */
const BAR_CELL = String.fromCharCode(0x2501)

/**
 * Whether this process may repaint one line.
 *
 * A repainting line needs a terminal it owns, and turbo only gives tasks one in
 * the TUI. `TURBO_HASH` is set in BOTH turbo UIs, so it cannot answer this; under
 * `--ui=stream` every `\r` becomes a new line and the bar turns into a wall of
 * text. `TURBO_IS_TUI` is the discriminator — `"true"` under the TUI, absent
 * under `--ui=stream` and outside turbo (verified with a probe workspace).
 */
export const isInteractive = (): boolean =>
    Boolean(process.stderr.isTTY) &&
    process.env['DEBUG'] === undefined &&
    (process.env['TURBO_HASH'] === undefined ||
        process.env['TURBO_IS_TUI'] === 'true')

/**
 * Columns the line may occupy.
 *
 * A wrapped line is not cosmetic: the terminal turns one repaint into TWO rows
 * and the next `\r\x1b[2K` clears only the second, so every frame leaves a
 * fragment above the bar. Under turbo's TUI the terminal width is NOT the budget —
 * turbo splits the screen into a task list and a scrollback pane and does not
 * expose the pane width to the task — so TUI output is capped at a safe width.
 */
export const columns = (): number =>
    process.env['TURBO_IS_TUI'] === 'true'
        ? 52
        : Math.max((process.stderr.columns ?? 80) - 1, 20)

/**
 * Visible length of a string, ignoring terminal control sequences.
 *
 * Every CSI sequence is stripped, not only the colour codes: a CARRIAGE RETURN
 * and the erase-line `\x1b[2K` are part of each frame this module writes, and
 * leaving them in made the width budget over-count by four columns per frame.
 * Found by a test that measured the emitted frame instead of the intended one.
 */
export const visibleLength = (value: string): number =>
    value.replace(/\r|\x1b\[[0-9;?]*[A-Za-z]/g, '').length

/** Cut a value to `max` visible columns, marking the cut with ASCII. */
export function clamp(value: string, max: number): string {
    if (max <= 0) return ''
    if (value.length <= max) return value
    if (max <= 3) return value.slice(0, Math.max(max, 0))
    return `${value.slice(0, max - 3)}...`
}

export interface ProgressLineOptions {
    /** Left-hand label: what is being worked on. */
    label: string
    /** Optional suffix describing the invocation (`[dev] [types]`). */
    detail?: string
    /**
     * Noun for the count, default `files`. A caller counting something else
     * (workspaces, steps) passes its own so the line does not lie.
     */
    unit?: string
    /**
     * Return false to suppress repainting entirely — used by a child process that
     * shares its parent's stderr, where two writers would erase each other.
     */
    enabled?: boolean
}

export interface ProgressLine {
    /** Open the line. `total` is the unit count this invocation will complete. */
    start(total: number): void
    /** Count `n` completed units and repaint. */
    add(n: number, detail?: string): void
    /** Print a permanent line above the bar (warnings must go through here). */
    log(message: string): void
    /** Replace the bar with one final line. */
    finish(summary: string): void
}

interface LineState {
    label: string
    detail: string | undefined
    unit: string
    total: number
    done: number
    spin: number
    drew: boolean
    startedAt: number
}

/**
 * Create one progress line.
 *
 * A factory, not a module singleton: two lines in one process (a parent and a
 * nested task) must not fight over shared state.
 */
export function createProgressLine(options: ProgressLineOptions): ProgressLine {
    const enabled = options.enabled !== false
    let state: LineState | undefined

    /** Erase the line so whatever prints next starts clean. */
    const clear = (): void => {
        if (state?.drew !== true) return
        process.stderr.write('\x1b[2K\r')
        state.drew = false
    }

    /**
     * Build one frame that fits the terminal.
     *
     * Allocation priority: the counts and a minimum-width bar always survive, then
     * the label, then the trailing detail. A long package name must not squeeze
     * the bar to nothing — the turbo pane hits that constantly.
     */
    const compose = (current: LineState, extra: string | undefined): string => {
        const width = columns()
        const shownTotal = Math.max(current.total, current.done)
        const counts = `${String(current.done)}${c.dim(
            ` / ${String(shownTotal)} ${current.unit}`
        )}`
        const frame = SPINNER[current.spin % SPINNER.length] ?? SPINNER_FIRST
        const parts = [current.detail, extra].filter(
            (part): part is string => part !== undefined && part !== ''
        )
        // Plain until the end: `clamp` slices by character, which would cut an
        // escape sequence in half if the colour were applied first.
        let text = parts.length > 0 ? ` ${parts.join(' ')}` : ''

        const MIN_BAR = 10
        // spinner + 3 separators + trailing space
        const chrome = 5
        const room = Math.max(width - chrome - visibleLength(counts), MIN_BAR)

        const barWidth = Math.max(Math.min(BAR_WIDTH, room - MIN_BAR), MIN_BAR)
        const labelRoom = room - barWidth
        const label = clamp(current.label, labelRoom)
        // Detail takes what the label did not, so it is always the first to go.
        text = clamp(text, Math.max(labelRoom - visibleLength(label), 0))

        const filled =
            shownTotal > 0
                ? Math.round((current.done / shownTotal) * barWidth)
                : 0
        const bar =
            (filled > 0 ? c.cyan(BAR_CELL.repeat(filled)) : '') +
            (filled < barWidth ? c.dim(BAR_CELL.repeat(barWidth - filled)) : '')

        return `\r\x1b[2K${c.cyan(frame)} ${label} ${bar} ${counts}${
            text === '' ? '' : c.dim(text)
        }`
    }

    const render = (detail: string | undefined): void => {
        if (state === undefined) return
        process.stderr.write(compose(state, detail))
        state.drew = true
    }

    return {
        start(total) {
            state = {
                label: options.label,
                detail: options.detail,
                unit: options.unit ?? 'files',
                total: Math.max(total, 1),
                done: 0,
                spin: 0,
                drew: false,
                startedAt: performance.now(),
            }
            if (!enabled) return
            // `process.exit` skips `finally`; without this a failed run leaves a
            // half-drawn bar in front of the shell prompt.
            process.once('exit', clear)
            if (isInteractive()) render(undefined)
        },

        add(n, detail) {
            if (state === undefined || n <= 0) return
            state.done += n
            state.spin += 1
            // The count comes from the caller, the total from its own prediction;
            // work it could not predict must widen the total instead of pinning
            // the bar below 100%.
            if (state.done > state.total) state.total = state.done
            if (enabled && isInteractive()) render(detail)
        },

        log(message) {
            clear()
            process.stderr.write(`${message}\n`)
            if (enabled && isInteractive() && state !== undefined) {
                render(undefined)
            }
        },

        finish(summary) {
            // A suppressed line prints nothing at all: it exists in a child process
            // whose parent already reports the result, so a second summary would
            // duplicate it.
            if (!enabled) return
            if (state === undefined) {
                console.log(summary)
                return
            }
            const elapsed = (
                (performance.now() - state.startedAt) /
                1000
            ).toFixed(1)
            state.done = state.total
            if (enabled && isInteractive()) {
                clear()
                process.stderr.write(`${summary} ${c.dim(`${elapsed}s`)}\n`)
            } else {
                // No terminal to repaint: keep one greppable line per run.
                console.log(summary)
            }
            state = undefined
        },
    }
}
