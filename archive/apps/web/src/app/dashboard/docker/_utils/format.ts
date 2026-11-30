/**
 * Pure formatting helpers for the Node engine pages (sizes, ids).
 * Deterministic on purpose: no locale/timezone lookups, so server and client agree.
 *
 * Ages, deadlines and durations live in `lib/format/time`; this file keeps only
 * the docker-local byte and id shapes.
 */

import { formatBytes } from '@/lib/format/bytes'

export { formatBytes }

/** First `length` characters of an id, dropping a `sha256:` prefix. */
export function shortId(id: string | null | undefined, length = 12): string {
    if (!id) return '—'
    const bare = id.startsWith('sha256:') ? id.slice(7) : id
    return bare.slice(0, length)
}
