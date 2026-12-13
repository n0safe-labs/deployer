import type { IncomingHttpHeaders } from 'node:http'

/**
 * `Bearer`, one or more spaces, then one run of non-space characters.
 *
 * The scheme is matched case-insensitively (RFC 7235 says it is); the token
 * itself is opaque and returned untouched. `$` rejects trailing text, so
 * `Bearer abc def` is not a token named `abc`.
 */
const BEARER_PATTERN = /^Bearer +(\S+)$/i

/**
 * Reads the bearer token from `authorization`, or `undefined`.
 *
 * This only parses: a missing header, another scheme, an empty token or
 * trailing junk return `undefined`, which the service turns into a 401.
 * Nothing here logs or throws, so a malformed credential cannot reach a log
 * line through this path.
 */
export function readBearerToken(
    headers: IncomingHttpHeaders
): string | undefined {
    // The declared type is `string`, but the header map permits an array; a
    // caller that builds the object by hand can pass one.
    const value = headers.authorization
    const raw = typeof value === 'string' ? value : value?.[0]
    if (raw === undefined) return undefined

    return BEARER_PATTERN.exec(raw.trim())?.[1]
}
