import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'
import { Effect } from 'effect'

import { accessDelegated, procedure } from '@deployer/nest-effect'
import type { RuntimeScope } from '@deployer/runtime-app-contracts'
import {
    domainAppVolumeSnapshotBackupContract,
    domainAppVolumeSnapshotDeleteContract,
    domainAppVolumeSnapshotRestoreContract,
    domainAppVolumeSnapshotsListContract,
    runtimeVolumeSnapshotsListQuerySchema,
} from '@deployer/runtime-app-contracts/modules/volume-snapshots/index'

import {
    G03_DELEGATED_REASON,
    authorizeG03Request,
    bodyOf,
    paramsOf,
    queryOf,
} from './runtime-app.g03.controller-helpers'
import {
    RuntimeAppG03InvalidArgumentError,
    mapRuntimeAppG03Error,
    type G03ErrorBuilders,
} from './runtime-app.g03.errors'
import { RuntimeAppNativeVolumeSnapshotsService } from './runtime-app.native-volume-snapshots.service'

import type { RuntimeVolumeSnapshotBackupInput } from '@deployer/runtime-app-contracts/modules/volume-snapshots/index'

const SNAPSHOT_READ_SCOPES = [
    'storage.read',
] as const satisfies readonly RuntimeScope[]
const SNAPSHOT_WRITE_SCOPES = [
    'storage.write',
] as const satisfies readonly RuntimeScope[]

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

/**
 * Runtime-app native volume snapshot routes (H03): tenant-scoped backup/restore/
 * delete/list over the operation ledger. Providers are never faked; pending,
 * failed and refused outcomes are returned truthfully.
 */
@Controller()
export class RuntimeAppNativeVolumeSnapshotsController {
    @Implement(domainAppVolumeSnapshotsListContract)
    list() {
        return procedure(domainAppVolumeSnapshotsListContract)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const builders = errors as unknown as G03ErrorBuilders
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    SNAPSHOT_READ_SCOPES
                )
                const service = yield* RuntimeAppNativeVolumeSnapshotsService
                const rawQuery = queryOf<Record<string, unknown>>(input, {})
                const parsedQuery =
                    runtimeVolumeSnapshotsListQuerySchema.safeParse(rawQuery)
                if (!parsedQuery.success) {
                    return yield* Effect.fail(
                        mapRuntimeAppG03Error(
                            new RuntimeAppG03InvalidArgumentError(
                                'invalid_query',
                                'Volume snapshot list query is invalid'
                            ),
                            claims,
                            builders
                        )
                    )
                }
                return yield* service
                    .list(claims, parsedQuery.data)
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG03Error(error, claims, builders)
                        )
                    )
            })
    }

    @Implement(domainAppVolumeSnapshotBackupContract)
    backup() {
        return procedure(domainAppVolumeSnapshotBackupContract)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    SNAPSHOT_WRITE_SCOPES
                )
                const service = yield* RuntimeAppNativeVolumeSnapshotsService
                const builders = errors as unknown as G03ErrorBuilders
                const body = bodyOf(input) as RuntimeVolumeSnapshotBackupInput
                return yield* service
                    .backupOperation(
                        claims,
                        {
                            volumeName: body.volumeName,
                            provider: body.provider,
                            ...(body.snapshotClass === undefined
                                ? {}
                                : { snapshotClass: body.snapshotClass }),
                        },
                        headerOf(context, 'idempotency-key') ?? undefined
                    )
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG03Error(error, claims, builders)
                        )
                    )
            })
    }

    @Implement(domainAppVolumeSnapshotRestoreContract)
    restore() {
        return procedure(domainAppVolumeSnapshotRestoreContract)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    SNAPSHOT_WRITE_SCOPES
                )
                const service = yield* RuntimeAppNativeVolumeSnapshotsService
                const builders = errors as unknown as G03ErrorBuilders
                const params = paramsOf<{ readonly operationId?: string }>(
                    input,
                    {}
                )
                const body = bodyOf(input) as {
                    readonly confirm?: boolean
                    readonly targetVolumeName?: string
                }
                return yield* service
                    .restoreOperation(
                        claims,
                        params.operationId ?? '',
                        {
                            confirm: body.confirm === true,
                            ...(body.targetVolumeName === undefined
                                ? {}
                                : { targetVolumeName: body.targetVolumeName }),
                        },
                        headerOf(context, 'idempotency-key') ?? undefined
                    )
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG03Error(error, claims, builders)
                        )
                    )
            })
    }

    @Implement(domainAppVolumeSnapshotDeleteContract)
    delete() {
        return procedure(domainAppVolumeSnapshotDeleteContract)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    SNAPSHOT_WRITE_SCOPES
                )
                const service = yield* RuntimeAppNativeVolumeSnapshotsService
                const builders = errors as unknown as G03ErrorBuilders
                const params = paramsOf<{ readonly operationId?: string }>(
                    input,
                    {}
                )
                return yield* service
                    .deleteOperation(
                        claims,
                        params.operationId ?? '',
                        headerOf(context, 'idempotency-key') ?? undefined
                    )
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG03Error(error, claims, builders)
                        )
                    )
            })
    }
}
