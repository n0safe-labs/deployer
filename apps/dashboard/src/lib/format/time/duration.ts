/**
 * Compact durations built from the largest two units: `45s`, `3m 05s`,
 * `2h 10m`, `1d 4h`.
 *
 * Sub-second input is truncated toward the whole second below. The smaller
 * shown unit is zero-padded for seconds and minutes (`3m 05s`, `2h 05m`) but
 * not for hours after days (`1d 4h`). Absent, non-finite, or negative input
 * renders as `—`; there is no signed-duration form.
 */

const FALLBACK = '—'

function pad2(value: number): string {
    return String(value).padStart(2, '0')
}

function fromTotalSeconds(totalSeconds: number): string {
    if (totalSeconds < 60) return `${String(totalSeconds)}s`

    const seconds = totalSeconds % 60
    if (totalSeconds < 3_600) {
        const minutes = Math.floor(totalSeconds / 60)
        return `${String(minutes)}m ${pad2(seconds)}s`
    }

    const minutes = Math.floor((totalSeconds % 3_600) / 60)
    if (totalSeconds < 86_400) {
        const hours = Math.floor(totalSeconds / 3_600)
        return `${String(hours)}h ${pad2(minutes)}m`
    }

    const hours = Math.floor((totalSeconds % 86_400) / 3_600)
    const days = Math.floor(totalSeconds / 86_400)
    return `${String(days)}d ${String(hours)}h`
}

export function formatDurationMs(value: number | null | undefined): string {
    if (value === null || value === undefined || !Number.isFinite(value))
        return FALLBACK
    if (value < 0) return FALLBACK
    return fromTotalSeconds(Math.floor(value / 1_000))
}

export function formatDurationSeconds(
    value: number | null | undefined
): string {
    if (value === null || value === undefined || !Number.isFinite(value))
        return FALLBACK
    if (value < 0) return FALLBACK
    return fromTotalSeconds(Math.floor(value))
}
