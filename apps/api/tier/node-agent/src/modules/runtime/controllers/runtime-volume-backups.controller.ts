import { Controller } from '@nestjs/common'
import { Effect, Option } from 'effect'

import type { UnixContext } from '@deployer/effect-unix'
import { procedure } from '@deployer/nest-effect'
import { runtimeVolumeBackupsContract } from '@deployer/runtime-app-contracts/modules/volume-backups/index'

import { RuntimeIdempotencyService } from '../services/runtime-idempotency.service'
import { RuntimeUsageMeter } from '../services/runtime-usage-meter.service'
import {
    RuntimeVolumeBackupsService,
    RuntimeVolumeBackupsInvalidArgumentError,
} from '../services/runtime-volume-backups.service'

import {
    domainCallOf,
    headerValue,
    jsonBytesOf,
    mapRuntimeError,
    recordUsageBytes,
    runtimeError,
    runtimeGate,
    unwrapBody,
    type RuntimeErrorBuilders,
} from './runtime.controller'

function recordOf(input: unknown): Record<string, unknown> {
    return typeof input === 'object' && input !== null
        ? (input as Record<string, unknown>)
        : {}
}

function queryOfInput(input: unknown): unknown {
    const record = recordOf(input)
    return record.query !== undefined ? record.query : input
}

function paramsOfInput(input: unknown): Record<string, unknown> {
    const record = recordOf(input)
    return typeof record.params === 'object' && record.params !== null
        ? (record.params as Record<string, unknown>)
        : record
}

function bodyOfInput(input: unknown): unknown {
    return unwrapBody(input) ?? {}
}

function mapVolumeBackupError(
    error: unknown,
    context: UnixContext,
    errors: RuntimeErrorBuilders
): unknown {
    if (error instanceof RuntimeVolumeBackupsInvalidArgumentError) {
        return errors.INVALID_ARGUMENT(
            runtimeError(context, {
                statusCode: 400,
                code: 'INVALID_ARGUMENT',
                message: error.message,
                reason: error.reason,
            })
        )
    }
    return mapRuntimeError(error, context, errors)
}

function idempotencyInputOf(context: UnixContext, body: unknown) {
    return {
        workload: {
            workloadId: context.workload.workloadId,
            deploymentId: context.workload.deploymentId,
        },
        key: headerValue(context, 'idempotency-key'),
        body,
        requestId: context.requestId,
        persistResponse: true,
    }
}

/** Workload runtime door: `/v1/storage/volume-backups` self-service procedures. */
@Controller()
export class RuntimeVolumeBackupsController {
    list() {
        return procedure(runtimeVolumeBackupsContract.list)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(
                    context,
                    errors,
                    '/v1/storage/volume-backups',
                    'GET'
                )
                const service = yield* RuntimeVolumeBackupsService
                const result = yield* service
                    .list(domainCallOf(context), queryOfInput(input))
                    .pipe(
                        Effect.mapError((error) =>
                            mapVolumeBackupError(error, context, errors)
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

    get() {
        return procedure(runtimeVolumeBackupsContract.get)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(
                    context,
                    errors,
                    '/v1/storage/volume-backups/{backupId}',
                    'GET'
                )
                const params = paramsOfInput(input)
                const service = yield* RuntimeVolumeBackupsService
                const result = yield* service
                    .get(
                        domainCallOf(context),
                        typeof params.backupId === 'string'
                            ? params.backupId
                            : ''
                    )
                    .pipe(
                        Effect.mapError((error) =>
                            mapVolumeBackupError(error, context, errors)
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

    create() {
        return procedure(runtimeVolumeBackupsContract.create)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(
                    context,
                    errors,
                    '/v1/storage/volume-backups',
                    'POST'
                )
                const body = unwrapBody(input)
                const service = yield* RuntimeVolumeBackupsService
                const idempotency = yield* RuntimeIdempotencyService
                const result = yield* idempotency
                    .run(
                        {
                            ...idempotencyInputOf(context, body),
                            procedure: 'storage.volumeBackups.create',
                        },
                        () => service.create(domainCallOf(context), body)
                    )
                    .pipe(
                        Effect.mapError((error) =>
                            mapVolumeBackupError(error, context, errors)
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
        return procedure(runtimeVolumeBackupsContract.restore)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(
                    context,
                    errors,
                    '/v1/storage/volume-backups/{backupId}/restore',
                    'POST'
                )
                const params = paramsOfInput(input)
                const body = bodyOfInput(input)
                const backupId =
                    typeof params.backupId === 'string' ? params.backupId : ''
                const service = yield* RuntimeVolumeBackupsService
                const idempotency = yield* RuntimeIdempotencyService
                const idempotencyBody = { backupId, body }
                const result = yield* idempotency
                    .run(
                        {
                            ...idempotencyInputOf(context, idempotencyBody),
                            procedure: 'storage.volumeBackups.restore',
                        },
                        () =>
                            service.restore(
                                domainCallOf(context),
                                backupId,
                                body
                            )
                    )
                    .pipe(
                        Effect.mapError((error) =>
                            mapVolumeBackupError(error, context, errors)
                        )
                    )
                const meter = yield* Effect.serviceOption(RuntimeUsageMeter)
                recordUsageBytes(
                    Option.isSome(meter) ? meter.value : undefined,
                    context,
                    jsonBytesOf(idempotencyBody),
                    jsonBytesOf(result.value)
                )
                return result.value
            })
    }

    drill() {
        return procedure(runtimeVolumeBackupsContract.drill)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(
                    context,
                    errors,
                    '/v1/storage/volume-backups/{backupId}/drill',
                    'POST'
                )
                const params = paramsOfInput(input)
                const backupId =
                    typeof params.backupId === 'string' ? params.backupId : ''
                const service = yield* RuntimeVolumeBackupsService
                const idempotency = yield* RuntimeIdempotencyService
                const idempotencyBody = { backupId }
                const result = yield* idempotency
                    .run(
                        {
                            ...idempotencyInputOf(context, idempotencyBody),
                            procedure: 'storage.volumeBackups.drill',
                        },
                        () => service.drill(domainCallOf(context), backupId)
                    )
                    .pipe(
                        Effect.mapError((error) =>
                            mapVolumeBackupError(error, context, errors)
                        )
                    )
                const meter = yield* Effect.serviceOption(RuntimeUsageMeter)
                recordUsageBytes(
                    Option.isSome(meter) ? meter.value : undefined,
                    context,
                    jsonBytesOf(idempotencyBody),
                    jsonBytesOf(result.value)
                )
                return result.value
            })
    }

    delete() {
        return procedure(runtimeVolumeBackupsContract.delete)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(
                    context,
                    errors,
                    '/v1/storage/volume-backups/{backupId}',
                    'DELETE'
                )
                const params = paramsOfInput(input)
                const backupId =
                    typeof params.backupId === 'string' ? params.backupId : ''
                const service = yield* RuntimeVolumeBackupsService
                const idempotency = yield* RuntimeIdempotencyService
                const idempotencyBody = { backupId }
                const result = yield* idempotency
                    .run(
                        {
                            ...idempotencyInputOf(context, idempotencyBody),
                            procedure: 'storage.volumeBackups.delete',
                        },
                        () => service.delete(domainCallOf(context), backupId)
                    )
                    .pipe(
                        Effect.mapError((error) =>
                            mapVolumeBackupError(error, context, errors)
                        )
                    )
                const meter = yield* Effect.serviceOption(RuntimeUsageMeter)
                recordUsageBytes(
                    Option.isSome(meter) ? meter.value : undefined,
                    context,
                    jsonBytesOf(idempotencyBody),
                    jsonBytesOf(result.value)
                )
                return result.value
            })
    }
}
