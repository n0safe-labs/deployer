/**
 * Server sentences sometimes carry a raw ISO timestamp ("last: 2026-11-22T02:17:01.922Z"). People read
 * "22 Nov, 02:17", so every such stamp in a sentence is replaced with the viewer's local, short form.
 * Anything that does not parse is left exactly as it came.
 *
 * This is the one formatter that is deliberately *not* pinned to `en-US`/UTC:
 * preserved verbatim from `src/lib/humanize.ts`, it renders in the viewer's
 * own locale and zone, as the original did.
 */
const ISO_STAMP = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z/g

export function humanizeStamps(text: string): string {
    return text.replace(ISO_STAMP, (stamp) => {
        const date = new Date(stamp)
        if (Number.isNaN(date.getTime())) return stamp
        return date.toLocaleString(undefined, {
            day: 'numeric',
            month: 'short',
            hour: '2-digit',
            minute: '2-digit',
        })
    })
}

/** Alias of {@link humanizeStamps}. */
export const humanizeTimestamps = humanizeStamps

/**
 * Alias of {@link humanizeStamps} for sentence-level text. For a single
 * instant, prefer `formatDateTime` from `./date` (UTC-pinned, `—` fallback).
 */
export const humanizeDateTime = humanizeStamps
