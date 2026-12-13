import type { IncomingHttpHeaders } from 'node:http'

/**
 * Whether `content-length` announces a body larger than the limit.
 *
 * This is the cheap pre-handler rejection: the request can be answered with a
 * 413 before auth or the oRPC handler sees it. It is not the enforcement —
 * `BodyLimitPlugin` counts the bytes that actually arrive, which is the only
 * check a chunked body (with no `content-length`) can be held to.
 *
 * A missing, non-numeric or negative length returns `false`: a malformed
 * header is left for the HTTP parser and the plugin, not guessed at here.
 */
export function exceedsBodyLimit(
    headers: IncomingHttpHeaders,
    limitBytes: number
): boolean {
    // The declared type is `string`, but the header map permits an array.
    const value = headers['content-length']
    const raw = typeof value === 'string' ? value : value?.[0]
    if (raw === undefined) return false

    const length = Number.parseInt(raw, 10)
    if (!Number.isSafeInteger(length) || length < 0) return false

    return length > limitBytes
}
