import { randomUUID } from 'node:crypto'

import type { IncomingHttpHeaders } from 'node:http'

/**
 * The response header that echoes the resolved id.
 *
 * It is also the log key: a caller quotes this header in a bug report and the
 * server greps it to find the matching lines.
 */
export const REQUEST_ID_HEADER = 'x-request-id'

/**
 * The longest request id accepted, in characters.
 *
 * 200 covers UUIDs and W3C trace ids while keeping the echoed header and every
 * log line short. `REQUEST_ID_PATTERN` is built from this value, so the limit
 * and the accepted length cannot drift apart.
 */
export const MAX_REQUEST_ID_LENGTH = 200

/**
 * An id is echoed in a response header and written to every log line, so a
 * caller-supplied value must not be able to inject either. Only an opaque run
 * of header-safe characters is accepted: no whitespace, quotes, commas,
 * control characters or newlines.
 */
const REQUEST_ID_PATTERN = new RegExp(
    `^[A-Za-z0-9._:-]{1,${String(MAX_REQUEST_ID_LENGTH)}}$`
)

/**
 * Resolves the request id, minting one when the header is missing or unsafe.
 *
 * `IncomingHttpHeaders` is indexed by header name and Node lowercases the
 * names it parses, so only the lower-case `x-request-id` key is read; a caller
 * that builds the object by hand must use that spelling too. An invalid value
 * is replaced rather than rejected: the request still runs, and the id that is
 * echoed is always safe for a header and a log line.
 */
export function resolveRequestId(headers: IncomingHttpHeaders): string {
    const header = headers[REQUEST_ID_HEADER]
    const raw = Array.isArray(header) ? header[0] : header
    const candidate = raw?.trim()

    if (candidate !== undefined && REQUEST_ID_PATTERN.test(candidate)) {
        return candidate
    }

    return randomUUID()
}
