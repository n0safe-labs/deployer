import { Controller } from '@nestjs/common'
import { ORPCError } from '@orpc/client'
import { Implement } from '@orpc/nest'
import { Effect } from 'effect'

import { accessDelegated, procedure } from '@deployer/nest-effect'
import {
    RUNTIME_REQUEST_ID_HEADER,
    RUNTIME_TRACEPARENT_HEADER,
    WORKLOAD_ASSERTION_HEADER,
} from '@deployer/runtime-app-contracts'
import { runtimeQuotaPolicyResolutionContract } from '@deployer/runtime-contracts'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'

import { authenticateRuntimeAppRequest } from './runtime-app.auth'
import { RuntimeAppGovernanceService } from './runtime-app-governance.service'

const DELEGATED =
    'the node agent signs the short-lived workload delegation assertion; this route verifies its signature, audience, expiry, request/trace binding, then resolves only that workload organization\u2019s quota policy'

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
    if (Array.isArray(value)) value = value[0]
    return typeof value === 'string' && value.length > 0 ? value : null
}

function authFailure(
    code: 'UNAUTHORIZED' | 'FORBIDDEN' | 'FAILED_DEPENDENCY',
    status: number,
    message: string
): ORPCError<string, unknown> {
    return new ORPCError(code, {
        message,
        data: { statusCode: status, code, message, orpcCode: code },
    })
}

/**
 * Node-agent quota policy resolution endpoint.
 *
 * Authenticated by the node's signed workload delegation assertion, the same
 * domain separation as `/app/v1/runtime/*`; it returns the effective quota
 * policy (or source:'default') for the workload's own organization/scopes.
 */
@Controller()
export class RuntimeAppQuotaPolicyResolutionController {
    @Implement(runtimeQuotaPolicyResolutionContract)
    resolve() {
        return procedure(runtimeQuotaPolicyResolutionContract)
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context }) {
                const platformSecret = yield* PlatformSecret
                const secrets = yield* platformSecret.accepted()
                const result = authenticateRuntimeAppRequest({
                    header: headerOf(context, WORKLOAD_ASSERTION_HEADER),
                    secrets,
                    audience: 'runtime',
                    requiredScopes: [],
                    headerRequestId: headerOf(
                        context,
                        RUNTIME_REQUEST_ID_HEADER
                    ),
                    headerTraceparent: headerOf(
                        context,
                        RUNTIME_TRACEPARENT_HEADER
                    ),
                })
                if (!result.ok) {
                    if (result.code === 'PERMISSION_DENIED') {
                        return yield* Effect.fail(
                            authFailure('FORBIDDEN', 403, result.message)
                        )
                    }
                    if (result.code === 'UNAVAILABLE') {
                        return yield* Effect.fail(
                            authFailure(
                                'FAILED_DEPENDENCY',
                                424,
                                result.message
                            )
                        )
                    }
                    return yield* Effect.fail(
                        authFailure('UNAUTHORIZED', 401, result.message)
                    )
                }
                const claims = result.claims
                const service = yield* RuntimeAppGovernanceService
                return yield* service.quotaEffective(claims.organizationId, {
                    projectId: claims.projectId,
                    environmentId: claims.environmentId,
                    serviceId: claims.serviceId,
                    workloadId: claims.sub,
                })
            })
    }
}
