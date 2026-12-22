import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'
import { Effect } from 'effect'

import { accessDelegated, procedure } from '@deployer/nest-effect'
import {
    RUNTIME_REQUEST_ID_HEADER,
    RUNTIME_TRACEPARENT_HEADER,
    WORKLOAD_ASSERTION_HEADER,
    type RuntimeScope,
    type WorkloadAssertionClaims,
} from '@deployer/runtime-app-contracts'
import { runtimeDomainAppAccessLogContract } from '@deployer/runtime-app-contracts/modules/access-log/index'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'

import {
    RuntimeAppAccessLogError,
    RuntimeAppAccessLogService,
} from './runtime-app.access-log.service'
import {
    authenticateRuntimeAppRequest,
    failRuntimeAppAuth,
    type RuntimeAppAuthErrorBuilders,
} from './runtime-app.auth'

const DELEGATED_REASON =
    'the node agent signs the short-lived workload delegation assertion; this domain verifies its signature, audience, expiry, request/trace binding and required workload scope, then serves only access-log aggregates for hosts attributed to the workload\u2019s own service'

const DOMAIN_SCOPES = ['identity'] as const satisfies readonly RuntimeScope[]

type ErrorPayload = {
    readonly statusCode: number
    readonly code: RuntimeAppAccessLogError['code']
    readonly message: string
    readonly reason: string
    readonly orpcCode: string
    readonly requestId: string
    readonly details: Record<string, unknown>
}

type ContractErrorOptions = {
    readonly message: string
    readonly data: ErrorPayload
}

type AccessLogErrorBuilders = {
    readonly INVALID_ARGUMENT: (options: ContractErrorOptions) => unknown
    readonly PERMISSION_DENIED: (options: ContractErrorOptions) => unknown
    readonly FAILED_PRECONDITION: (options: ContractErrorOptions) => unknown
    readonly UNAVAILABLE: (options: ContractErrorOptions) => unknown
}

function headerOf(context: unknown, name: string): string | null {
    if (context === null || typeof context !== 'object') return null
    const request: unknown = Reflect.get(context, 'request')
    if (request === null || typeof request !== 'object') return null
    const headers: unknown = Reflect.get(request, 'headers')
    if (headers === null || headers === undefined) return null
    if (typeof (headers as { get?: unknown }).get === 'function') {
        const value = (headers as { get(name: string): string | null }).get(
            name
        )
        return typeof value === 'string' && value.length > 0 ? value : null
    }
    if (typeof headers !== 'object') return null
    const record = headers as Record<string, unknown>
    let value: unknown = record[name]
    if (value === undefined) value = record[name.toLowerCase()]
    if (value === undefined) {
        const matchingKey = Object.keys(record).find(
            (key) => key.toLowerCase() === name.toLowerCase()
        )
        if (matchingKey !== undefined) value = record[matchingKey]
    }
    if (Array.isArray(value)) value = value[0]
    return typeof value === 'string' && value.length > 0 ? value : null
}

function authorizeRequest(
    context: unknown,
    errors: AccessLogErrorBuilders
): Effect.Effect<WorkloadAssertionClaims, unknown, PlatformSecret> {
    return Effect.gen(function* () {
        const platformSecret = yield* PlatformSecret
        const secrets = yield* platformSecret.accepted()
        const result = authenticateRuntimeAppRequest({
            header: headerOf(context, WORKLOAD_ASSERTION_HEADER),
            secrets,
            audience: 'runtime',
            requiredScopes: DOMAIN_SCOPES,
            headerRequestId: headerOf(context, RUNTIME_REQUEST_ID_HEADER),
            headerTraceparent: headerOf(context, RUNTIME_TRACEPARENT_HEADER),
        })
        if (!result.ok)
            return yield* failRuntimeAppAuth(
                errors as unknown as RuntimeAppAuthErrorBuilders,
                result
            )
        return result.claims
    })
}

function mapAccessLogError(
    error: unknown,
    claims: WorkloadAssertionClaims,
    errors: AccessLogErrorBuilders
): unknown {
    const failure =
        error instanceof RuntimeAppAccessLogError
            ? error
            : new RuntimeAppAccessLogError(
                  503,
                  'UNAVAILABLE',
                  'access_log_unavailable',
                  'The access log store is unavailable'
              )
    const options: ContractErrorOptions = {
        message: failure.message,
        data: {
            statusCode: failure.statusCode,
            code: failure.code,
            message: failure.message,
            reason: failure.reason,
            orpcCode: failure.code,
            requestId: claims.requestId,
            details: {
                reason: failure.reason,
                ...failure.details,
                ...(claims.traceparent === null
                    ? {}
                    : { traceparent: claims.traceparent }),
            },
        },
    }
    switch (failure.code) {
        case 'INVALID_ARGUMENT':
            return errors.INVALID_ARGUMENT(options)
        case 'PERMISSION_DENIED':
            return errors.PERMISSION_DENIED(options)
        case 'FAILED_PRECONDITION':
            return errors.FAILED_PRECONDITION(options)
        case 'UNAVAILABLE':
            return errors.UNAVAILABLE(options)
    }
}

/** Delegated runtime-domain own-scope access-log query. */
@Controller()
export class RuntimeAppAccessLogController {
    @Implement(runtimeDomainAppAccessLogContract)
    query() {
        return procedure(runtimeDomainAppAccessLogContract)
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeRequest(context, errors)
                const service = yield* RuntimeAppAccessLogService
                return yield* service
                    .query(
                        claims,
                        input.query ?? {
                            window: '1h',
                            limit: 100,
                            source: 'all',
                        }
                    )
                    .pipe(
                        Effect.mapError((error) =>
                            mapAccessLogError(error, claims, errors)
                        )
                    )
            })
    }
}
