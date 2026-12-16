import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'

/**
 * Typed service outcomes for the G03 app-facing storage and database routes.
 *
 * The service fails with these (never with provider/secret text) and the
 * controllers translate them into the canonical runtime error payload. Reasons
 * are bounded machine-readable codes; messages are safe sentences.
 */
export type RuntimeAppG03ErrorCode =
    | 'INVALID_ARGUMENT'
    | 'PERMISSION_DENIED'
    | 'NOT_FOUND'
    | 'CONFLICT'
    | 'FAILED_PRECONDITION'
    | 'RESOURCE_EXHAUSTED'
    | 'UNAVAILABLE'

export class RuntimeAppG03Error extends Error {
    readonly reason: string
    readonly code: RuntimeAppG03ErrorCode
    readonly statusCode: number
    readonly details: Record<string, unknown>

    constructor(
        code: RuntimeAppG03ErrorCode,
        statusCode: number,
        reason: string,
        message: string,
        details: Record<string, unknown> = {}
    ) {
        super(message)
        this.name = 'RuntimeAppG03Error'
        this.code = code
        this.statusCode = statusCode
        this.reason = reason
        this.details = details
    }
}

export class RuntimeAppG03InvalidArgumentError extends RuntimeAppG03Error {
    constructor(reason: string, message = 'Invalid request argument') {
        super('INVALID_ARGUMENT', 400, reason, message)
        this.name = 'RuntimeAppG03InvalidArgumentError'
    }
}

export class RuntimeAppG03ForbiddenError extends RuntimeAppG03Error {
    constructor(
        reason: string,
        message = 'Request is not allowed for this workload'
    ) {
        super('PERMISSION_DENIED', 403, reason, message)
        this.name = 'RuntimeAppG03ForbiddenError'
    }
}

export class RuntimeAppG03NotFoundError extends RuntimeAppG03Error {
    constructor(reason: string, message = 'Runtime app resource not found') {
        super('NOT_FOUND', 404, reason, message)
        this.name = 'RuntimeAppG03NotFoundError'
    }
}

export class RuntimeAppG03ConflictError extends RuntimeAppG03Error {
    constructor(reason: string, message = 'Runtime app resource conflict') {
        super('CONFLICT', 409, reason, message)
        this.name = 'RuntimeAppG03ConflictError'
    }
}

export class RuntimeAppG03PreconditionError extends RuntimeAppG03Error {
    constructor(
        reason: string,
        message = 'Runtime app precondition failed',
        details: Record<string, unknown> = {}
    ) {
        super('FAILED_PRECONDITION', 412, reason, message, details)
        this.name = 'RuntimeAppG03PreconditionError'
    }
}

export class RuntimeAppG03QuotaExceededError extends RuntimeAppG03Error {
    constructor(
        reason: string,
        message = 'Runtime app quota exceeded',
        details: Record<string, unknown> = {}
    ) {
        super('RESOURCE_EXHAUSTED', 429, reason, message, details)
        this.name = 'RuntimeAppG03QuotaExceededError'
    }
}

export class RuntimeAppG03UnavailableError extends RuntimeAppG03Error {
    constructor(
        reason: string,
        message = 'Runtime app service is unavailable',
        details: Record<string, unknown> = {}
    ) {
        super('UNAVAILABLE', 503, reason, message, details)
        this.name = 'RuntimeAppG03UnavailableError'
    }
}

export type RuntimeAppG03ServiceError =
    | RuntimeAppG03InvalidArgumentError
    | RuntimeAppG03ForbiddenError
    | RuntimeAppG03NotFoundError
    | RuntimeAppG03ConflictError
    | RuntimeAppG03PreconditionError
    | RuntimeAppG03QuotaExceededError
    | RuntimeAppG03UnavailableError

export type G03ErrorPayload = {
    readonly statusCode: number
    readonly code: RuntimeAppG03ErrorCode | 'UNAUTHENTICATED'
    readonly message: string
    readonly reason: string
    readonly orpcCode: string
    readonly requestId: string
    readonly details: Record<string, unknown>
}

export type G03ContractErrorOptions = {
    readonly message: string
    readonly data: G03ErrorPayload
}

export type G03ErrorBuilders = {
    readonly INVALID_ARGUMENT: (options: G03ContractErrorOptions) => unknown
    readonly PERMISSION_DENIED: (options: G03ContractErrorOptions) => unknown
    readonly NOT_FOUND: (options: G03ContractErrorOptions) => unknown
    readonly CONFLICT: (options: G03ContractErrorOptions) => unknown
    readonly FAILED_PRECONDITION: (options: G03ContractErrorOptions) => unknown
    readonly RESOURCE_EXHAUSTED: (options: G03ContractErrorOptions) => unknown
    readonly UNAVAILABLE: (options: G03ContractErrorOptions) => unknown
}

function g03ErrorOptions(
    claims: WorkloadAssertionClaims,
    error: RuntimeAppG03Error
): G03ContractErrorOptions {
    return {
        message: error.message,
        data: {
            statusCode: error.statusCode,
            code: error.code,
            reason: error.reason,
            message: error.message,
            orpcCode: error.code,
            requestId: claims.requestId,
            details: {
                reason: error.reason,
                traceparent: claims.traceparent,
                ...error.details,
            },
        },
    }
}

/** Convert a typed G03 service failure into the contract error builder call. */
export function mapRuntimeAppG03Error(
    error: unknown,
    claims: WorkloadAssertionClaims,
    errors: G03ErrorBuilders
): unknown {
    if (!(error instanceof RuntimeAppG03Error)) {
        return errors.UNAVAILABLE({
            message: 'Runtime app service is unavailable',
            data: {
                statusCode: 503,
                code: 'UNAVAILABLE',
                reason: 'runtime_app_unavailable',
                message: 'Runtime app service is unavailable',
                orpcCode: 'UNAVAILABLE',
                requestId: claims.requestId,
                details: {
                    reason: 'runtime_app_unavailable',
                    traceparent: claims.traceparent,
                },
            },
        })
    }
    const options = g03ErrorOptions(claims, error)
    switch (error.code) {
        case 'INVALID_ARGUMENT':
            return errors.INVALID_ARGUMENT(options)
        case 'PERMISSION_DENIED':
            return errors.PERMISSION_DENIED(options)
        case 'NOT_FOUND':
            return errors.NOT_FOUND(options)
        case 'CONFLICT':
            return errors.CONFLICT(options)
        case 'FAILED_PRECONDITION':
            return errors.FAILED_PRECONDITION(options)
        case 'RESOURCE_EXHAUSTED':
            return errors.RESOURCE_EXHAUSTED(options)
        case 'UNAVAILABLE':
            return errors.UNAVAILABLE(options)
    }
}
