/**
 * The two failures the incident screens answer differently from "the API is down".
 *
 * oRPC carries the status on `data` and a code on the error; both spellings are
 * accepted so a direct throw and a serialized payload behave the same. A 404 is not
 * retryable, and a 403 will never succeed on retry — both deserve their own copy.
 */
interface ErrorShape {
    code?: unknown
    status?: unknown
    data?: { status?: unknown; code?: unknown } | null
}

function shapeOf(error: unknown): ErrorShape | null {
    return typeof error === 'object' && error !== null ? error : null
}

export function isForbiddenError(error: unknown): boolean {
    const shape = shapeOf(error)
    if (shape === null) return false
    return (
        shape.code === 'FORBIDDEN' ||
        shape.status === 403 ||
        shape.data?.status === 403 ||
        shape.data?.code === 'FORBIDDEN'
    )
}

export function isMissingError(error: unknown): boolean {
    const shape = shapeOf(error)
    if (shape === null) return false
    return (
        shape.code === 'NOT_FOUND' ||
        shape.status === 404 ||
        shape.data?.status === 404 ||
        shape.data?.code === 'NOT_FOUND'
    )
}
