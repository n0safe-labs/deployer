import { Controller } from '@nestjs/common'
import { Effect, Option } from 'effect'

import type { UnixContext } from '@deployer/effect-unix'
import { procedure } from '@deployer/nest-effect'
import {
    DATABASE_CREDENTIAL_PROCEDURE_REGISTRY_ADDITIONS,
    runtimeDatabasesContract,
    runtimeProcedureForPath,
    type RuntimeFeature,
} from '@deployer/runtime-app-contracts'

import { RuntimeDatabaseCredentialsService } from '../services/runtime-database-credentials.service'
import { RuntimeIdempotencyService } from '../services/runtime-idempotency.service'
import { RuntimeUsageMeter } from '../services/runtime-usage-meter.service'
import { RuntimeService } from '../services/runtime.service'

import {
    domainCallOf,
    featureUnsupported,
    headerValue,
    jsonBytesOf,
    mapRuntimeError,
    permissionDenied,
    recordUsageBytes,
    runtimeGate,
    scopeDeniedMessage,
    unwrapBody,
} from './runtime.controller'

import type { RuntimeErrorBuilders } from './runtime.controller'

/**
 * Gate a database credential procedure. Once the shared protocol registry
 * includes `DATABASE_CREDENTIAL_PROCEDURE_REGISTRY_ADDITIONS` this is exactly
 * `runtimeGate`; before integration it falls back to the same feature/scope
 * definition from the module's exported registry additions.
 */
export function databaseCredentialGate(
    context: UnixContext,
    errors: RuntimeErrorBuilders,
    path: string,
    method: string
): Effect.Effect<unknown, unknown, RuntimeService> {
    if (runtimeProcedureForPath(path, method) !== undefined) {
        return runtimeGate(context, errors, path, method)
    }
    const definition = DATABASE_CREDENTIAL_PROCEDURE_REGISTRY_ADDITIONS.find(
        (entry) => entry.path === path && entry.method === method
    )
    if (definition === undefined) {
        return runtimeGate(context, errors, path, method)
    }
    if (!context.workload.scopes.includes(definition.scope)) {
        return Effect.fail(
            errors.PERMISSION_DENIED(
                permissionDenied(scopeDeniedMessage(definition.scope), context)
            )
        )
    }
    return Effect.gen(function* () {
        const runtime = yield* RuntimeService
        const info = yield* runtime.info()
        const feature = definition.feature as RuntimeFeature
        if (!info.features.includes(feature)) {
            return yield* Effect.fail(
                errors.FAILED_PRECONDITION(
                    featureUnsupported(feature, info, context)
                )
            )
        }
        return info
    })
}

@Controller()
export class RuntimeAppDatabaseCredentialsController {
    credentialsList() {
        return procedure(runtimeDatabasesContract.credentials.list)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* databaseCredentialGate(
                    context,
                    errors,
                    '/v1/databases/credentials',
                    'GET'
                )
                const service = yield* RuntimeDatabaseCredentialsService
                const result = yield* service
                    .list(domainCallOf(context), input.query)
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeError(error, context, errors)
                        )
                    )
                const meter = yield* Effect.serviceOption(RuntimeUsageMeter)
                recordUsageBytes(
                    Option.isSome(meter) ? meter.value : undefined,
                    context,
                    0,
                    jsonBytesOf(result)
                )
                return result
            })
    }

    credentialLease() {
        return procedure(runtimeDatabasesContract.credentials.lease)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* databaseCredentialGate(
                    context,
                    errors,
                    '/v1/databases/credentials/lease',
                    'POST'
                )
                const body = unwrapBody(input)
                const service = yield* RuntimeDatabaseCredentialsService
                const idempotency = yield* RuntimeIdempotencyService
                const result = yield* idempotency
                    .run(
                        {
                            workload: {
                                workloadId: context.workload.workloadId,
                                deploymentId: context.workload.deploymentId,
                            },
                            procedure: 'databases.credentials.lease',
                            key: headerValue(context, 'idempotency-key'),
                            body,
                            requestId: context.requestId,
                            persistResponse: true,
                        },
                        () => service.lease(domainCallOf(context), body)
                    )
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeError(error, context, errors)
                        )
                    )
                const meter = yield* Effect.serviceOption(RuntimeUsageMeter)
                recordUsageBytes(
                    Option.isSome(meter) ? meter.value : undefined,
                    context,
                    jsonBytesOf(body),
                    jsonBytesOf(result.value)
                )
                return result.value
            })
    }

    credentialRedeem() {
        return procedure(runtimeDatabasesContract.credentials.redeem)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* databaseCredentialGate(
                    context,
                    errors,
                    '/v1/databases/credentials/redeem',
                    'POST'
                )
                const body = unwrapBody(input)
                const service = yield* RuntimeDatabaseCredentialsService
                const idempotency = yield* RuntimeIdempotencyService
                const result = yield* idempotency
                    .run(
                        {
                            workload: {
                                workloadId: context.workload.workloadId,
                                deploymentId: context.workload.deploymentId,
                            },
                            procedure: 'databases.credentials.redeem',
                            key: headerValue(context, 'idempotency-key'),
                            body,
                            requestId: context.requestId,
                            persistResponse: false,
                        },
                        () => service.redeem(domainCallOf(context), body)
                    )
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeError(error, context, errors)
                        )
                    )
                const meter = yield* Effect.serviceOption(RuntimeUsageMeter)
                recordUsageBytes(
                    Option.isSome(meter) ? meter.value : undefined,
                    context,
                    jsonBytesOf(body),
                    jsonBytesOf(result.value)
                )
                return result.value
            })
    }

    credentialRevoke() {
        return procedure(runtimeDatabasesContract.credentials.revoke)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* databaseCredentialGate(
                    context,
                    errors,
                    '/v1/databases/credentials/revoke',
                    'POST'
                )
                const body = unwrapBody(input)
                const service = yield* RuntimeDatabaseCredentialsService
                const idempotency = yield* RuntimeIdempotencyService
                const result = yield* idempotency
                    .run(
                        {
                            workload: {
                                workloadId: context.workload.workloadId,
                                deploymentId: context.workload.deploymentId,
                            },
                            procedure: 'databases.credentials.revoke',
                            key: headerValue(context, 'idempotency-key'),
                            body,
                            requestId: context.requestId,
                            persistResponse: true,
                        },
                        () => service.revoke(domainCallOf(context), body)
                    )
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeError(error, context, errors)
                        )
                    )
                const meter = yield* Effect.serviceOption(RuntimeUsageMeter)
                recordUsageBytes(
                    Option.isSome(meter) ? meter.value : undefined,
                    context,
                    jsonBytesOf(body),
                    jsonBytesOf(result.value)
                )
                return result.value
            })
    }

    connectionDelivery() {
        return procedure(runtimeDatabasesContract.connectionDelivery)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* databaseCredentialGate(
                    context,
                    errors,
                    '/v1/databases/connection-delivery',
                    'GET'
                )
                const service = yield* RuntimeDatabaseCredentialsService
                const result = yield* service
                    .connectionDelivery(domainCallOf(context), input.query)
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeError(error, context, errors)
                        )
                    )
                const meter = yield* Effect.serviceOption(RuntimeUsageMeter)
                recordUsageBytes(
                    Option.isSome(meter) ? meter.value : undefined,
                    context,
                    0,
                    jsonBytesOf(result)
                )
                return result
            })
    }
}

export const NODE_AGENT_DATABASE_CREDENTIAL_CONTROLLERS = [
    RuntimeAppDatabaseCredentialsController,
]
