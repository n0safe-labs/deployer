import { Controller } from '@nestjs/common'
import { Effect } from 'effect'

import type { UnixContext } from '@deployer/effect-unix'
import { procedure } from '@deployer/nest-effect'
import {
    ACCESS_LOG_FEATURE,
    ACCESS_LOG_READ_SCOPE,
    runtimeAccessLogSourcesContract,
} from '@deployer/runtime-app-contracts'

import { RuntimeAccessLogService } from '../services/runtime-access-log.service'
import {
    RuntimePeerGatewayError,
    type RuntimePeerCall,
} from '../services/runtime-peer-gateway.service'
import { RuntimeService } from '../services/runtime.service'

type RuntimeErrorCode =
    | 'INVALID_ARGUMENT'
    | 'PERMISSION_DENIED'
    | 'FAILED_PRECONDITION'
    | 'UNAVAILABLE'

type ContractErrorOptions = {
    readonly message: string
    readonly data: {
        readonly statusCode: number
        readonly code: RuntimeErrorCode
        readonly message: string
        readonly reason: string
        readonly orpcCode: string
        readonly requestId: string
        readonly details: Record<string, unknown>
    }
}

type AccessLogErrorBuilders = {
    readonly INVALID_ARGUMENT: (options: ContractErrorOptions) => unknown
    readonly PERMISSION_DENIED: (options: ContractErrorOptions) => unknown
    readonly FAILED_PRECONDITION: (options: ContractErrorOptions) => unknown
    readonly UNAVAILABLE: (options: ContractErrorOptions) => unknown
}

function traceparentOf(context: UnixContext): string | null {
    const value = (context as UnixContext & { readonly traceparent?: string })
        .traceparent
    return typeof value === 'string' && value.trim() !== '' ? value : null
}

function callOf(context: UnixContext): RuntimePeerCall {
    return {
        workload: context.workload,
        requestId: context.requestId,
        traceparent: traceparentOf(context),
    }
}

function errorOptions(
    context: UnixContext,
    statusCode: number,
    code: RuntimeErrorCode,
    message: string,
    reason: string,
    details: Record<string, unknown> = {}
): ContractErrorOptions {
    const traceparent = traceparentOf(context)
    return {
        message,
        data: {
            statusCode,
            code,
            message,
            reason,
            orpcCode: code,
            requestId: context.requestId,
            details: {
                reason,
                ...details,
                ...(traceparent === null ? {} : { traceparent }),
            },
        },
    }
}

function mapAccessLogError(
    error: unknown,
    context: UnixContext,
    errors: AccessLogErrorBuilders
): unknown {
    const failure =
        error instanceof RuntimePeerGatewayError
            ? error
            : new RuntimePeerGatewayError(
                  'UNAVAILABLE',
                  503,
                  'access_log_unavailable',
                  'Access log sources are unavailable'
              )
    if (failure.code === 'INVALID_ARGUMENT') {
        return errors.INVALID_ARGUMENT(
            errorOptions(
                context,
                400,
                'INVALID_ARGUMENT',
                failure.message,
                failure.reason,
                failure.details
            )
        )
    }
    if (failure.code === 'PERMISSION_DENIED') {
        return errors.PERMISSION_DENIED(
            errorOptions(
                context,
                403,
                'PERMISSION_DENIED',
                failure.message,
                failure.reason,
                failure.details
            )
        )
    }
    if (failure.code === 'FAILED_PRECONDITION') {
        return errors.FAILED_PRECONDITION(
            errorOptions(
                context,
                412,
                'FAILED_PRECONDITION',
                failure.message,
                failure.reason,
                failure.details
            )
        )
    }
    return errors.UNAVAILABLE(
        errorOptions(
            context,
            503,
            'UNAVAILABLE',
            failure.message,
            failure.reason,
            failure.details
        )
    )
}

/** Workload runtime door: `/v1/access-log/sources` honest source availability. */
@Controller()
export class RuntimeH05AccessLogController {
    sources() {
        return procedure(runtimeAccessLogSourcesContract)
            .$context<UnixContext>()
            .effect(function* ({ context, errors }) {
                const runtime = yield* RuntimeService
                const info = yield* runtime.info()
                if (
                    !(info.features as readonly string[]).includes(
                        ACCESS_LOG_FEATURE
                    )
                ) {
                    return yield* Effect.fail(
                        errors.FAILED_PRECONDITION(
                            errorOptions(
                                context,
                                412,
                                'FAILED_PRECONDITION',
                                `Runtime feature ${ACCESS_LOG_FEATURE} is not enabled on this agent`,
                                'feature_unsupported',
                                { feature: ACCESS_LOG_FEATURE }
                            )
                        )
                    )
                }
                if (!context.workload.scopes.includes(ACCESS_LOG_READ_SCOPE)) {
                    return yield* Effect.fail(
                        errors.PERMISSION_DENIED(
                            errorOptions(
                                context,
                                403,
                                'PERMISSION_DENIED',
                                `Workload token lacks required scope: ${ACCESS_LOG_READ_SCOPE}`,
                                'scope_missing',
                                { scope: ACCESS_LOG_READ_SCOPE }
                            )
                        )
                    )
                }
                const service = yield* RuntimeAccessLogService
                return yield* service
                    .sources(callOf(context))
                    .pipe(
                        Effect.mapError((error) =>
                            mapAccessLogError(error, context, errors)
                        )
                    )
            })
    }
}
