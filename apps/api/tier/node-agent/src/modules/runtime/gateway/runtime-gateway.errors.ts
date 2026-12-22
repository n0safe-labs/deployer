/** Canonical runtime-protocol error codes a gateway refusal can carry. */
export type RuntimeGatewayErrorCode =
    | 'INVALID_ARGUMENT'
    | 'UNAUTHENTICATED'
    | 'PERMISSION_DENIED'
    | 'NOT_FOUND'
    | 'CONFLICT'
    | 'FAILED_PRECONDITION'
    | 'RESOURCE_EXHAUSTED'
    | 'UNAVAILABLE'
    | 'DEADLINE_EXCEEDED'
    | 'INTERNAL'

export type RuntimeGatewayErrorOptions = {
    readonly status: number
    readonly code: RuntimeGatewayErrorCode
    readonly reason: string
    readonly message: string
    readonly retryAfterMs?: number
    readonly dependency?: string
    readonly manualPath?: string
    readonly details?: Record<string, unknown>
}

/**
 * A typed runtime gateway refusal. Messages and details never contain a raw
 * token, nonce or secret; they carry only stable reasons and safe metadata.
 */
export class RuntimeGatewayError extends Error {
    readonly status: number
    readonly code: RuntimeGatewayErrorCode
    readonly reason: string
    readonly retryAfterMs?: number
    readonly dependency?: string
    readonly manualPath?: string
    readonly details: Record<string, unknown>

    constructor(options: RuntimeGatewayErrorOptions) {
        super(options.message)
        this.name = 'RuntimeGatewayError'
        this.status = options.status
        this.code = options.code
        this.reason = options.reason
        if (options.retryAfterMs !== undefined) {
            this.retryAfterMs = options.retryAfterMs
        }
        if (options.dependency !== undefined) {
            this.dependency = options.dependency
        }
        if (options.manualPath !== undefined) {
            this.manualPath = options.manualPath
        }
        this.details = {
            ...options.details,
            ...(options.dependency === undefined
                ? {}
                : { dependency: options.dependency }),
            ...(options.manualPath === undefined
                ? {}
                : { manualPath: options.manualPath }),
            ...(options.retryAfterMs === undefined
                ? {}
                : { retryAfterMs: options.retryAfterMs }),
        }
    }
}

export function gatewayStoreUnavailable(
    operation = 'unknown'
): RuntimeGatewayError {
    return new RuntimeGatewayError({
        status: 503,
        code: 'UNAVAILABLE',
        reason: 'gateway_store_unavailable',
        message: 'The node-local runtime gateway store is unavailable.',
        details: { operation },
    })
}

export function gatewaySessionInvalid(): RuntimeGatewayError {
    return new RuntimeGatewayError({
        status: 401,
        code: 'UNAUTHENTICATED',
        reason: 'gateway_session_invalid',
        message: 'The gateway session token is missing or invalid.',
    })
}

export function gatewaySessionExpired(): RuntimeGatewayError {
    return new RuntimeGatewayError({
        status: 401,
        code: 'UNAUTHENTICATED',
        reason: 'gateway_session_expired',
        message: 'The gateway session has expired.',
    })
}

export function gatewaySessionRevoked(): RuntimeGatewayError {
    return new RuntimeGatewayError({
        status: 401,
        code: 'UNAUTHENTICATED',
        reason: 'gateway_session_revoked',
        message: 'The gateway session has been revoked.',
    })
}

export function gatewaySessionNotFound(): RuntimeGatewayError {
    return new RuntimeGatewayError({
        status: 404,
        code: 'NOT_FOUND',
        reason: 'gateway_session_not_found',
        message: 'The gateway session was not found.',
    })
}

export function gatewayWorkloadPrincipalRequired(): RuntimeGatewayError {
    return new RuntimeGatewayError({
        status: 403,
        code: 'PERMISSION_DENIED',
        reason: 'gateway_workload_principal_required',
        message:
            'A workload-bound gateway session is required to proxy runtime procedures.',
    })
}

export function gatewayAuthFailed(
    cause: string,
    message = 'Gateway token verification failed.'
): RuntimeGatewayError {
    return new RuntimeGatewayError({
        status: 401,
        code: 'UNAUTHENTICATED',
        reason: 'gateway_auth_failed',
        message,
        details: { cause },
    })
}
