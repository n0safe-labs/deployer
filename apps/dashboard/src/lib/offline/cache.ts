/**
 * The cached-response contract shared by the service worker, the banner and the tests.
 *
 * A cached response carries `X-Deployer-Cached-At` (the ISO instant it was stored).
 * The worker posts `offline-served` to every window when it serves one, so the
 * offline banner can name the data's age instead of saying "offline" and leaving
 * the reader to guess.
 */

export const CACHED_AT_HEADER = 'X-Deployer-Cached-At'

/** The one message type the worker sends to windows after serving cached data. */
export const OFFLINE_SERVED_MESSAGE = 'offline-served' as const

export interface OfflineServedMessage {
    readonly type: typeof OFFLINE_SERVED_MESSAGE
    /** The request URL the cached response answered. */
    readonly url: string
    /** ISO timestamp from `X-Deployer-Cached-At`; empty when the header was absent. */
    readonly cachedAt: string
}

/** A headers-like object, so this runs against `Response`, `Headers` or a test double. */
interface HeadersLike {
    get(name: string): string | null
}

/** The cached-at instant as an ISO string, or `null` when absent/unreadable. */
export function readCachedAt(headers: HeadersLike): string | null {
    const raw = headers.get(CACHED_AT_HEADER)
    if (raw === null || raw.trim() === '') return null
    const date = new Date(raw)
    return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

/**
 * "2026-12-13 03:04 UTC", or "an unknown time" for a missing/unreadable stamp.
 * Fixed UTC so the worker, the banner and a test say the same thing.
 */
export function formatCachedAt(
    value: string | number | Date | null | undefined
): string {
    if (value === null || value === undefined || value === '') {
        return 'an unknown time'
    }
    const date = value instanceof Date ? value : new Date(value)
    if (Number.isNaN(date.getTime())) return 'an unknown time'
    return `${date.toISOString().slice(0, 16).replace('T', ' ')} UTC`
}

/** Narrow a `message` event's data to the worker's offline notice. */
export function isOfflineServedMessage(
    value: unknown
): value is OfflineServedMessage {
    if (typeof value !== 'object' || value === null) return false
    const record = value as {
        type?: unknown
        url?: unknown
        cachedAt?: unknown
    }
    return (
        record.type === OFFLINE_SERVED_MESSAGE &&
        typeof record.url === 'string' &&
        typeof record.cachedAt === 'string'
    )
}
