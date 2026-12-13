import { UnixAuthError } from '../auth/auth.errors'

/**
 * The JSON body of an error this transport answers.
 *
 * It is caller-safe by construction: `code` and `message` are chosen for the
 * caller, and the request id is the only field that ties the answer to the
 * server log. A caller reporting a failure must quote that id.
 */
export type UnixErrorBody = {
    readonly code: string
    readonly message: string
    readonly requestId: string
}

/**
 * A status and the body to write for it.
 *
 * `unixErrorBody` makes the bodies for this mapper and for the service's
 * explicit 401, 404 and 413 paths, so one shape covers every rejection.
 */
export type UnixErrorResponse = {
    readonly status: number
    readonly body: UnixErrorBody
}

/**
 * Builds an error body.
 *
 * A plain constructor on purpose: the routing and body-limit branches know
 * their status and code up front, and constructing the same shape by hand
 * would let it drift from the mapper's.
 */
export function unixErrorBody(
    code: string,
    message: string,
    requestId: string
): UnixErrorBody {
    return { code, message, requestId }
}

/**
 * Maps any thrown value to a response that is safe to send.
 *
 * A `UnixAuthError` is a deliberate rejection by the auth layer: its status is
 * used when it is a 4xx/5xx, and anything else becomes a 500, because a
 * provider must not answer 200 or 302 on a refusal. Its `code` and `message`
 * are caller-safe by contract, so they are kept.
 *
 * Every other value becomes a generic 500. Its message, stack, the token and
 * the headers are dropped: an unknown dependency can throw anything, and none
 * of it was written for this caller. The request id is the only way to
 * correlate the response with the server log.
 */
export function toErrorResponse(
    error: unknown,
    requestId: string
): UnixErrorResponse {
    if (error instanceof UnixAuthError) {
        return {
            status: rejectionStatus(error.status),
            body: unixErrorBody(error.code, error.message, requestId),
        }
    }

    return {
        status: 500,
        body: unixErrorBody(
            'INTERNAL_SERVER_ERROR',
            'Internal server error',
            requestId
        ),
    }
}

/**
 * A rejection is never a success: a provider that sets `status` below 400,
 * above 599 or to a non-integer fails as a 500, not as a redirect or a 200.
 */
function rejectionStatus(status: number): number {
    if (!Number.isInteger(status) || status < 400 || status > 599) return 500
    return status
}
