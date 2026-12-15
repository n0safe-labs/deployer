import { UNIX_TIMEOUT_HEADER } from '../unix-protocol'

import type { IncomingHttpHeaders } from 'node:http'


export type RequestTimeoutResult =
    | { readonly ok: true; readonly timeoutMs: number }
    | { readonly ok: false; readonly message: string }

/**
 * Parse the optional `X-Deployer-Timeout-Ms` request header.
 *
 * Absent uses the configured default/maximum (30 s unless overridden).
 * Present values must be a positive decimal integer; larger values are
 * clamped to `maxTimeoutMs`. Anything malformed is a typed 400.
 */
export function resolveRequestTimeoutMs(
    headers: IncomingHttpHeaders,
    maxTimeoutMs: number
): RequestTimeoutResult {
    const header = headers[UNIX_TIMEOUT_HEADER]
    const raw = Array.isArray(header) ? header[0] : header
    if (raw === undefined) {
        return { ok: true, timeoutMs: maxTimeoutMs }
    }
    const text = raw.trim()
    if (!/^\d+$/.test(text)) {
        return {
            ok: false,
            message: `The ${UNIX_TIMEOUT_HEADER} header must be a positive integer`,
        }
    }
    const value = Number(text)
    if (!Number.isSafeInteger(value) || value < 1) {
        return {
            ok: false,
            message: `The ${UNIX_TIMEOUT_HEADER} header must be a positive integer`,
        }
    }
    return { ok: true, timeoutMs: Math.min(value, maxTimeoutMs) }
}
