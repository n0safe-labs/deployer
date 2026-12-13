import type { ServerResponse } from 'node:http'

/**
 * Whether the thrown value is one of Node's own write errors.
 *
 * A header write on a socket that died raises `ERR_STREAM_WRITE_AFTER_END` or
 * `ERR_HTTP_HEADERS_SENT`. An error path must not throw after the response is
 * gone, but anything that is not an `Error` with a Node `ERR_*` code is a real
 * bug and is rethrown.
 */
function isHttpWriteError(error: unknown): boolean {
    return (
        error instanceof Error &&
        'code' in error &&
        typeof error.code === 'string' &&
        error.code.startsWith('ERR_')
    )
}

/**
 * Writes a JSON text body unless a response is already under way.
 *
 * `headersSent` and `writableEnded` make this safe to call from every failure
 * branch: the first writer wins and a later one quietly does nothing. The
 * header writes are guarded too, because the socket can die between the check
 * and the write; `end` does not throw on a destroyed response. `content-length`
 * uses the byte length, not the string length, so multi-byte bodies are framed
 * correctly.
 */
export function writeJsonText(
    response: ServerResponse,
    status: number,
    payload: string
): void {
    if (response.headersSent || response.writableEnded) return

    try {
        response.statusCode = status
        response.setHeader('content-type', 'application/json; charset=utf-8')
        response.setHeader('content-length', Buffer.byteLength(payload))
    } catch (error) {
        if (isHttpWriteError(error)) return
        throw error
    }

    response.end(payload)
}

/**
 * JSON-encodes `body` and writes it with `writeJsonText`.
 *
 * A convenience for the fixed bodies — health, errors — that keeps the
 * first-writer-wins and dead-socket rules in one place.
 */
export function writeJson(
    response: ServerResponse,
    status: number,
    body: unknown
): void {
    writeJsonText(response, status, JSON.stringify(body))
}
