import { Controller } from '@nestjs/common'
import { Effect, Option } from 'effect'

import type { UnixContext } from '@deployer/effect-unix'
import { procedure } from '@deployer/nest-effect'
import { runtimeVolumeSnapshotsContract } from '@deployer/runtime-app-contracts/modules/volume-snapshots/index'

import { RuntimeIdempotencyService } from '../services/runtime-idempotency.service'
import { RuntimeUsageMeter } from '../services/runtime-usage-meter.service'
import {
    RuntimeVolumeSnapshotsInvalidArgumentError,
    RuntimeVolumeSnapshotsService,
} from '../services/runtime-volume-snapshots.service'
import { RuntimeService, type RuntimeInfo } from '../services/runtime.service'

import {
    domainCallOf,
    featureUnsupported,
    headerValue,
    jsonBytesOf,
    mapRuntimeError,
    permissionDenied,
    recordUsageBytes,
    runtimeError,
    runtimeGate,
    scopeDeniedMessage,
    unwrapBody,
    type RuntimeErrorBuilders,
} from './runtime.controller'

function gate(
    context: UnixContext,
    errors: RuntimeErrorBuilders,
    path: string,
    method: 'GET' | 'POST' | 'DELETE',
    scope: 'storage.read' | 'storage.write'
): Effect.Effect<RuntimeInfo, unknown, RuntimeService> {
    try {
        return runtimeGate(context, errors, path, method)
    } catch (error) {
        // ponytail: fallback until the shared protocol registry includes the
        // H03 volume-snapshot additions; remove when registry is wired.
        if (
            !(error instanceof Error) ||
            !error.message.startsWith('No procedure is mapped')
        ) {
            throw error
        }
        if (!context.workload.scopes.includes(scope)) {
            return Effect.fail(
                errors.PERMISSION_DENIED(
                    permissionDenied(scopeDeniedMessage(scope), context)
                )
            )
        }
        return Effect.gen(function* () {
            const runtime = yield* RuntimeService
            const info = yield* runtime.info()
            if (!info.features.includes('storage')) {
                return yield* Effect.fail(
                    errors.FAILED_PRECONDITION(
                        featureUnsupported('storage', info, context)
                    )
                )
            }
            return info
        })
    }
}

function paramsOf(input: unknown): { readonly operationId: string } {
    if (typeof input === 'object' && input !== null && 'params' in input) {
        const params = (input as { readonly params?: unknown }).params
        if (typeof params === 'object' && params !== null) {
            const id = (params as { readonly operationId?: unknown })
                .operationId
            if (typeof id === 'string') return { operationId: id }
        }
    }
    if (typeof input === 'object' && input !== null) {
        const id = (input as { readonly operationId?: unknown }).operationId
        if (typeof id === 'string') return { operationId: id }
    }
    return { operationId: '' }
}

function mapVolumeSnapshotsError(
    error: unknown,
    context: UnixContext,
    errors: RuntimeErrorBuilders
): unknown {
    if (error instanceof RuntimeVolumeSnapshotsInvalidArgumentError) {
        return errors.INVALID_ARGUMENT(
            runtimeError(context, {
                statusCode: 400,
                code: 'INVALID_ARGUMENT',
                message: error.message,
                reason: error.reason,
            })
        )
    }
    return mapRuntimeError(error, context, errors, {
        reason: 'volume_snapshots_unavailable',
        message: 'Volume snapshot service is unavailable',
    })
}

const BACKUP_PATH = '/v1/volume-snapshots'
const READ_SCOPE = 'storage.read' as const
const WRITE_SCOPE = 'storage.write' as const

/** Workload runtime door: `/v1/volume-snapshots` native backup/restore/delete. */
@Controller()
export class RuntimeVolumeSnapshotsController {
    list() {
        return procedure(runtimeVolumeSnapshotsContract.list)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* gate(context, errors, BACKUP_PATH, 'GET', READ_SCOPE)
                const service = yield* RuntimeVolumeSnapshotsService
                const query =
                    typeof input === 'object' && 'query' in input
                        ? ((input as { readonly query?: unknown }).query ?? {})
                        : {}
                const result = yield* service
                    .list(domainCallOf(context), query)
                    .pipe(
                        Effect.mapError((error) =>
                            mapVolumeSnapshotsError(error, context, errors)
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

    backup() {
        return procedure(runtimeVolumeSnapshotsContract.backup)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* gate(context, errors, BACKUP_PATH, 'POST', WRITE_SCOPE)
                const body = unwrapBody(input)
                const service = yield* RuntimeVolumeSnapshotsService
                const idempotency = yield* RuntimeIdempotencyService
                const result = yield* idempotency
                    .run(
                        {
                            workload: {
                                workloadId: context.workload.workloadId,
                                deploymentId: context.workload.deploymentId,
                            },
                            procedure: 'volumeSnapshots.backup',
                            key: headerValue(context, 'idempotency-key'),
                            body,
                            requestId: context.requestId,
                        },
                        () => service.backup(domainCallOf(context), body)
                    )
                    .pipe(
                        Effect.mapError((error) =>
                            mapVolumeSnapshotsError(error, context, errors)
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

    restore() {
        return procedure(runtimeVolumeSnapshotsContract.restore)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                const { operationId } = paramsOf(input)
                yield* gate(
                    context,
                    errors,
                    `/v1/volume-snapshots/${operationId}/restore`,
                    'POST',
                    WRITE_SCOPE
                )
                const body =
                    typeof input === 'object' && 'body' in input
                        ? ((input as { readonly body?: unknown }).body ?? {})
                        : {}
                const service = yield* RuntimeVolumeSnapshotsService
                const idempotency = yield* RuntimeIdempotencyService
                const result = yield* idempotency
                    .run(
                        {
                            workload: {
                                workloadId: context.workload.workloadId,
                                deploymentId: context.workload.deploymentId,
                            },
                            procedure: 'volumeSnapshots.restore',
                            key: headerValue(context, 'idempotency-key'),
                            body: { operationId, body },
                            requestId: context.requestId,
                        },
                        () =>
                            service.restore(
                                domainCallOf(context),
                                operationId,
                                body
                            )
                    )
                    .pipe(
                        Effect.mapError((error) =>
                            mapVolumeSnapshotsError(error, context, errors)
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

    delete() {
        return procedure(runtimeVolumeSnapshotsContract.delete)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                const { operationId } = paramsOf(input)
                yield* gate(
                    context,
                    errors,
                    `/v1/volume-snapshots/${operationId}`,
                    'DELETE',
                    WRITE_SCOPE
                )
                const service = yield* RuntimeVolumeSnapshotsService
                const idempotency = yield* RuntimeIdempotencyService
                const result = yield* idempotency
                    .run(
                        {
                            workload: {
                                workloadId: context.workload.workloadId,
                                deploymentId: context.workload.deploymentId,
                            },
                            procedure: 'volumeSnapshots.delete',
                            key: headerValue(context, 'idempotency-key'),
                            body: { operationId },
                            requestId: context.requestId,
                        },
                        () => service.delete(domainCallOf(context), operationId)
                    )
                    .pipe(
                        Effect.mapError((error) =>
                            mapVolumeSnapshotsError(error, context, errors)
                        )
                    )
                const meter = yield* Effect.serviceOption(RuntimeUsageMeter)
                recordUsageBytes(
                    Option.isSome(meter) ? meter.value : undefined,
                    context,
                    0,
                    jsonBytesOf(result.value)
                )
                return result.value
            })
    }
}
