import { ORPCError } from '@orpc/server'

import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'

import {
    RuntimeAppG03Error,
    mapRuntimeAppG03Error,
    type G03ErrorBuilders,
    type G03ErrorPayload,
    type RuntimeAppG03ErrorCode,
} from './runtime-app.g03.errors'

export {
    RuntimeAppG03ConflictError,
    RuntimeAppG03Error,
    RuntimeAppG03ForbiddenError,
    RuntimeAppG03InvalidArgumentError,
    RuntimeAppG03NotFoundError,
    RuntimeAppG03PreconditionError,
    RuntimeAppG03QuotaExceededError,
    RuntimeAppG03UnavailableError,
    mapRuntimeAppG03Error,
} from './runtime-app.g03.errors'
export type {
    G03ErrorBuilders,
    RuntimeAppG03ErrorCode,
    RuntimeAppG03ServiceError,
} from './runtime-app.g03.errors'

/** G04 typed 413: bounded payload/task output caps. */
export class RuntimeAppG04PayloadTooLargeError extends Error {
    readonly reason: string
    readonly statusCode = 413
    readonly code = 'PAYLOAD_TOO_LARGE'

    constructor(
        reason = 'payload_too_large',
        message = 'Payload is too large'
    ) {
        super(message)
        this.name = 'RuntimeAppG04PayloadTooLargeError'
        this.reason = reason
    }
}

export type RuntimeAppG04Error =
    RuntimeAppG03Error | RuntimeAppG04PayloadTooLargeError

export type RuntimeAppG04ServiceError =
    | import('./runtime-app.g03.errors').RuntimeAppG03ServiceError
    | RuntimeAppG04PayloadTooLargeError

export type G04ContractErrorOptions = {
    readonly message: string
    readonly data: G03ErrorPayload & { readonly statusCode: number }
}

export type G04ErrorBuilders = G03ErrorBuilders & {
    readonly PAYLOAD_TOO_LARGE?: (options: G04ContractErrorOptions) => unknown
}

function payloadTooLargeOptions(
    claims: WorkloadAssertionClaims,
    error: RuntimeAppG04PayloadTooLargeError
): G04ContractErrorOptions {
    return {
        message: error.message,
        data: {
            statusCode: 413,
            code: 'RESOURCE_EXHAUSTED' as RuntimeAppG03ErrorCode,
            reason: error.reason,
            message: error.message,
            orpcCode: 'PAYLOAD_TOO_LARGE',
            requestId: claims.requestId,
            details: {
                reason: error.reason,
                traceparent: claims.traceparent,
            },
        },
    }
}

/**
 * Map G04 service failures to the contract errors. Jobs create currently has
 * no PAYLOAD_TOO_LARGE builder in the contract, so we throw the canonical
 * ORPCError shape (same precedent as the G02 controller) when the builder is
 * absent; events publish declares the builder and gets it directly.
 */
export function mapRuntimeAppG04Error(
    error: unknown,
    claims: WorkloadAssertionClaims,
    errors: G04ErrorBuilders
): unknown {
    if (error instanceof RuntimeAppG04PayloadTooLargeError) {
        const options = payloadTooLargeOptions(claims, error)
        const builder = errors.PAYLOAD_TOO_LARGE
        return builder !== undefined
            ? builder(options)
            : new ORPCError('PAYLOAD_TOO_LARGE', {
                  message: options.message,
                  data: options.data,
              })
    }
    return mapRuntimeAppG03Error(error, claims, errors)
}
