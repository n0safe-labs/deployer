import { randomUUID } from 'node:crypto'

export const IDEMPOTENCY_KEY_HEADER = 'Idempotency-Key'

/** Generate an opaque key suitable for the `Idempotency-Key` header. */
export function createIdempotencyKey(prefix = 'idem'): string {
    const clean = prefix.trim() === '' ? 'idem' : prefix.trim()
    return `${clean}_${randomUUID()}`
}

function assertKey(value: string): void {
    if (value.trim() === '') {
        throw new TypeError('idempotencyKey must not be empty.')
    }
}

/** Copy headers and set `Idempotency-Key`; input is never mutated. */
export function withIdempotencyHeader(
    headers: HeadersInit | undefined,
    idempotencyKey: string
): Headers
export function withIdempotencyHeader(idempotencyKey: string): Headers
export function withIdempotencyHeader(
    headersOrKey: HeadersInit | string | undefined,
    maybeKey?: string
): Headers {
    const headers =
        typeof headersOrKey === 'string' || headersOrKey === undefined
            ? new Headers()
            : new Headers(headersOrKey)
    const key = typeof headersOrKey === 'string' ? headersOrKey : maybeKey
    if (key === undefined) {
        throw new TypeError(
            'withIdempotencyHeader requires an idempotency key.'
        )
    }
    assertKey(key)
    headers.set(IDEMPOTENCY_KEY_HEADER, key)
    return headers
}
