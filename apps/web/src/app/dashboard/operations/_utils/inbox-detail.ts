/**
 * `detail` arrives as prose with raw ISO timestamps inside it — an approval row
 * reads `… · expires 2026-10-25T14:22:00.000Z` (`derive-attention-items.ts:129`)
 * and a silent node row prints `(last: …Z)` (`:219`).
 *
 * The row cannot reformat a string the server already wrote, and the contract
 * carries no `expiresAt` field yet, so the one honest fix is to find the
 * timestamps in the prose and render each through the time contract (relative
 * word, absolute UTC in `title`, ISO in `dateTime`). Acceptance 4: no inbox row
 * prints an ISO timestamp, and every absolute time says UTC.
 *
 * Delete this the day `attentionItemSchema` carries structured `expiresAt` /
 * `evidence[]`.
 */
export type DetailPart =
    | { readonly kind: 'text'; readonly text: string }
    | { readonly kind: 'time'; readonly iso: string }

/** ISO 8601 with `Z` or an offset; the derivations emit `toISOString()` only. */
const ISO_TIMESTAMP =
    /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})/g

export function splitDetail(text: string): DetailPart[] {
    const parts: DetailPart[] = []
    let cursor = 0
    for (const match of text.matchAll(ISO_TIMESTAMP)) {
        const at = match.index
        if (at > cursor) {
            parts.push({ kind: 'text', text: text.slice(cursor, at) })
        }
        parts.push({ kind: 'time', iso: match[0] })
        cursor = at + match[0].length
    }
    if (cursor < text.length) {
        parts.push({ kind: 'text', text: text.slice(cursor) })
    }
    return parts
}
