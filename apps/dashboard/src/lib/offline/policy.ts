/**
 * The offline contract: what the console may do without a network, and what it must
 * refuse in words rather than pretend.
 *
 * The service worker (`public/sw.js`) is plain JavaScript served outside the Next
 * bundle, so it cannot import this module. It mirrors `OFFLINE_READ_ONLY_ROUTES`
 * between the `BEGIN`/`END` markers and `policy.spec.ts` asserts the two lists agree.
 * One list, two runtimes, a test that fails when they drift.
 */

/** The typed refusal every offline write gets. Never queued, never reported as success. */
export const OFFLINE_READ_ONLY_CODE = 'offline_read_only' as const
export type OfflineErrorCode = typeof OFFLINE_READ_ONLY_CODE

export const OFFLINE_READ_ONLY_MESSAGE =
    'This console is offline and read-only. The action was not sent. Reconnect, then try again.'

/**
 * A write attempted without a network.
 *
 * The code is the contract: callers branch on `code`, not on a message or an HTTP
 * status, and the UI can show the same sentence the service worker returns.
 */
export class OfflineError extends Error {
    readonly code: OfflineErrorCode = OFFLINE_READ_ONLY_CODE

    constructor(message: string = OFFLINE_READ_ONLY_MESSAGE) {
        super(message)
        this.name = 'OfflineError'
    }
}

/** The browser's own on-line flag, or `null` outside a browser (a test, the server render). */
export function navigatorOnline(): boolean | null {
    if (typeof navigator === 'undefined') return null
    return navigator.onLine
}

/**
 * Whether this tab is offline.
 *
 * `navigator.onLine` is the browser's answer, not a probe: it can say `true` on a
 * captive portal. It is still the right first gate, because a failed request is
 * caught by the service worker and by each mutation's error path; this function is
 * what prevents an offline screen from *offering* a write.
 *
 * The optional argument exists so a test can state the fact instead of stubbing a
 * global. Application code calls `isOffline()`.
 */
export function isOffline(online: boolean | null = navigatorOnline()): boolean {
    return online === false
}

/** Throw the typed refusal before a write is attempted offline. */
export function assertOnline(message?: string): void {
    if (isOffline()) throw new OfflineError(message)
}

/**
 * The routes whose cached page may stand in for the network while offline.
 *
 * These are read-only screens: the board, approvals, the assistant, the inbox and
 * the release ledger. A settings or access screen is deliberately absent — an
 * operator should not read a stale permission page, and the service worker sends an
 * uncached navigation to `/offline` instead.
 */
export const OFFLINE_READ_ONLY_ROUTES = [
    '/',
    '/approvals',
    '/assistant',
    '/inbox',
    '/inbox/incidents',
    '/releases',
] as const

/** Whether a pathname belongs to the read-only offline allowlist (exact or child route). */
export function isOfflineReadablePath(pathname: string): boolean {
    const clean = pathname.split('?')[0]?.split('#')[0] ?? pathname
    return OFFLINE_READ_ONLY_ROUTES.some(
        (route) =>
            clean === route || (route !== '/' && clean.startsWith(`${route}/`))
    )
}

/** The JSON body a refused write receives; the UI shows `message` verbatim. */
export function offlineWriteRefusal(
    message: string = OFFLINE_READ_ONLY_MESSAGE
): { code: OfflineErrorCode; message: string } {
    return { code: OFFLINE_READ_ONLY_CODE, message }
}

/** Does an unknown value carry the typed offline refusal? */
export function isOfflineRefusal(
    value: unknown
): value is { code: OfflineErrorCode; message: string } {
    if (typeof value !== 'object' || value === null) return false
    const record = value as { code?: unknown; message?: unknown }
    return (
        record.code === OFFLINE_READ_ONLY_CODE &&
        typeof record.message === 'string'
    )
}

/**
 * Does an unknown thrown value (an ORPC/mutation error) mean the worker refused
 * a write offline?
 *
 * The worker answers a non-GET offline with `{ code: 'offline_read_only',
 * message }`; the transport may surface that as a top-level code, nested under
 * `data.code`/`data.reason`, or only as the message text. Callers branch on
 * this to show `OFFLINE_READ_ONLY_MESSAGE` verbatim instead of a generic
 * failure — and never as a success.
 */
export function offlineRefusalFromError(value: unknown): boolean {
    if (typeof value !== 'object' || value === null) return false
    const record = value as {
        code?: unknown
        message?: unknown
        data?: { code?: unknown; reason?: unknown } | null
    }
    const codes = [record.code, record.data?.code, record.data?.reason]
    if (
        codes.some(
            (candidate) =>
                typeof candidate === 'string' &&
                candidate.toLowerCase() === OFFLINE_READ_ONLY_CODE
        )
    ) {
        return true
    }
    return (
        typeof record.message === 'string' &&
        (record.message.includes(OFFLINE_READ_ONLY_CODE) ||
            record.message.includes('offline and read-only'))
    )
}
