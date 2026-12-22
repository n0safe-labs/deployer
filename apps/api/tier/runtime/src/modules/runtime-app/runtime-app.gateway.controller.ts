import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'
import { Effect } from 'effect'

import { accessDelegated, procedure } from '@deployer/nest-effect'
import {
    GATEWAY_NODE_ASSERTION_HEADER,
    runtimeGatewayAppInstanceVerifyContract,
    verifyGatewayNodeAssertion,
} from '@deployer/runtime-app-contracts/modules/gateway/index'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { AppInstanceService } from '@deployer/shared/core/modules/platform-ingress/services/app-instance.service'

import { bodyOf } from './runtime-app.g03.controller-helpers'

const DELEGATED_REASON =
    'node agent signs short-lived gateway node assertion with platform secret ring; this route verifies signature/audience/expiry then verifies the app-instance token through AppInstanceService'

type GatewayErrorCode = 'UNAUTHENTICATED' | 'UNAVAILABLE'

type GatewayErrorPayload = {
    readonly statusCode: number
    readonly code: GatewayErrorCode
    readonly message: string
    readonly reason: string
    readonly orpcCode: string
    readonly requestId?: string
    readonly details: Record<string, unknown>
}

type ContractErrorOptions = {
    readonly message: string
    readonly data: GatewayErrorPayload
}

type GatewayErrorBuilders = {
    readonly UNAUTHENTICATED: (options: ContractErrorOptions) => unknown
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

function requestIdOf(context: unknown): string | undefined {
    if (context === null || typeof context !== 'object') return undefined
    const value: unknown = Reflect.get(context, 'requestId')
    return typeof value === 'string' && value.length > 0 ? value : undefined
}

function usableSecrets(secrets: readonly string[]): string[] {
    return (Array.isArray(secrets) ? secrets : []).filter(
        (secret): secret is string =>
            typeof secret === 'string' && secret.trim().length > 0
    )
}

function failGatewayError(
    errors: GatewayErrorBuilders,
    code: GatewayErrorCode,
    reason: string,
    message: string,
    context: unknown
): Effect.Effect<never, unknown> {
    const requestId = requestIdOf(context)
    const options: ContractErrorOptions = {
        message,
        data: {
            statusCode: code === 'UNAUTHENTICATED' ? 401 : 503,
            code,
            message,
            reason,
            orpcCode: code,
            ...(requestId === undefined ? {} : { requestId }),
            details: { reason },
        },
    }
    return Effect.fail(
        code === 'UNAUTHENTICATED'
            ? errors.UNAUTHENTICATED(options)
            : errors.UNAVAILABLE(options)
    )
}

/** Runtime-domain gateway app-instance token verification route. */
@Controller()
export class RuntimeAppGatewayController {
    @Implement(runtimeGatewayAppInstanceVerifyContract)
    verify() {
        return procedure(runtimeGatewayAppInstanceVerifyContract)
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const builders = errors as unknown as GatewayErrorBuilders
                const platformSecret = yield* PlatformSecret
                const secrets = usableSecrets(yield* platformSecret.accepted())
                if (secrets.length === 0) {
                    return yield* failGatewayError(
                        builders,
                        'UNAVAILABLE',
                        'platform_secret_unavailable',
                        'Platform secret is unavailable',
                        context
                    )
                }

                const header = headerOf(context, GATEWAY_NODE_ASSERTION_HEADER)
                if (header === null || header.trim().length === 0) {
                    return yield* failGatewayError(
                        builders,
                        'UNAUTHENTICATED',
                        'gateway_node_assertion_missing',
                        'Gateway node assertion is missing',
                        context
                    )
                }

                const verified = verifyGatewayNodeAssertion(
                    header.trim(),
                    secrets
                )
                if (!verified.ok) {
                    return yield* failGatewayError(
                        builders,
                        'UNAUTHENTICATED',
                        `gateway_node_assertion_${verified.reason}`,
                        'Gateway node assertion is invalid',
                        context
                    )
                }

                const body = bodyOf(input) as { readonly token?: unknown }
                const token = typeof body.token === 'string' ? body.token : ''
                const appInstances = yield* AppInstanceService
                const result = yield* appInstances
                    .verifyToken(token)
                    .pipe(
                        Effect.catch(() =>
                            failGatewayError(
                                builders,
                                'UNAVAILABLE',
                                'app_instance_store_unavailable',
                                'App instance store is unavailable',
                                context
                            )
                        )
                    )
                if (!result.ok) {
                    return { ok: false as const, reason: result.reason }
                }
                return {
                    ok: true as const,
                    appInstanceId: result.instance.id,
                    label: result.instance.label,
                    kind: result.instance.kind,
                    scopes: [...result.claims.scopes],
                    tokenGeneration: result.instance.tokenGeneration,
                    expiresAt: result.instance.expiresAt.toISOString(),
                }
            })
    }
}
