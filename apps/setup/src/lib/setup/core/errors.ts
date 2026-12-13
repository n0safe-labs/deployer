import { ORPCError } from '@orpc/client'

/**
 * Human-readable message for any thrown error.
 *
 * A defined oRPC error carries the server's wording under `data.message` (the contract's standard
 * payload); anything else falls back to the error's own message, then to `fallback`.
 */
export function getErrorMessage(
    error: unknown,
    fallback = 'Something went wrong'
): string {
    if (error instanceof ORPCError) {
        const data: unknown = error.data
        if (typeof data === 'object' && data !== null && 'message' in data) {
            const message = (data as { message?: unknown }).message
            if (typeof message === 'string' && message.length > 0)
                return message
        }
    }
    if (error instanceof Error && error.message) return error.message
    return fallback
}
