/**
 * The one duration format: `45s` · `3m 05s` · `2h 10m` · `1d 4h`.
 * Seconds are padded inside a minute so the width does not jump between ticks.
 */

/** `185` -> `"3m 05s"`. `fallback` for absent / non-finite / negative input. */
export function formatDurationSeconds(
    totalSeconds: number | null | undefined,
    fallback = '—'
): string {
    if (
        totalSeconds === null ||
        totalSeconds === undefined ||
        !Number.isFinite(totalSeconds) ||
        totalSeconds < 0
    )
        return fallback
    const s = Math.floor(totalSeconds)
    const m = Math.floor(s / 60)
    const h = Math.floor(m / 60)
    const d = Math.floor(h / 24)
    if (d > 0) return `${String(d)}d ${String(h % 24)}h`
    if (h > 0) return `${String(h)}h ${String(m % 60)}m`
    if (m > 0) return `${String(m)}m ${String(s % 60).padStart(2, '0')}s`
    return `${String(s)}s`
}

/** `185_000` -> `"3m 05s"`. Delegates so milliseconds and seconds cannot drift. */
export function formatDurationMs(
    ms: number | null | undefined,
    fallback = '—'
): string {
    if (ms === null || ms === undefined || !Number.isFinite(ms)) return fallback
    return formatDurationSeconds(Math.floor(ms / 1000), fallback)
}
