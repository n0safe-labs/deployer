import { Context, Effect } from 'effect'

import {
    runtimeVolumeSnapshotBackupInputSchema,
    runtimeVolumeSnapshotDeleteSchema,
    runtimeVolumeSnapshotOperationEnvelopeSchema,
    runtimeVolumeSnapshotOperationIdParamsSchema,
    runtimeVolumeSnapshotRestoreInputSchema,
    runtimeVolumeSnapshotsListQuerySchema,
    runtimeVolumeSnapshotsListSchema,
} from '@deployer/runtime-app-contracts/modules/volume-snapshots/index'
import type {
    RuntimeVolumeSnapshotDelete,
    RuntimeVolumeSnapshotOperationEnvelope,
    RuntimeVolumeSnapshotsList,
} from '@deployer/runtime-app-contracts/modules/volume-snapshots/index'

import { NodeState } from '../../node/services/node-state/node-state.service'

import {
    RuntimeDomainGateway,
    type RuntimeDomainCall,
    type RuntimeDomainError,
} from './runtime-domain-gateway.service'

export class RuntimeVolumeSnapshotsInvalidArgumentError extends Error {
    readonly code = 'INVALID_ARGUMENT' as const

    constructor(
        readonly reason: string,
        message: string
    ) {
        super(message)
        this.name = 'RuntimeVolumeSnapshotsInvalidArgumentError'
    }
}

export type RuntimeVolumeSnapshotsServiceShape = {
    readonly list: (
        call: RuntimeDomainCall,
        query: unknown
    ) => Effect.Effect<
        RuntimeVolumeSnapshotsList,
        RuntimeVolumeSnapshotsInvalidArgumentError | RuntimeDomainError,
        RuntimeDomainGateway | NodeState
    >
    readonly backup: (
        call: RuntimeDomainCall,
        input: unknown
    ) => Effect.Effect<
        RuntimeVolumeSnapshotOperationEnvelope,
        RuntimeVolumeSnapshotsInvalidArgumentError | RuntimeDomainError,
        RuntimeDomainGateway | NodeState
    >
    readonly restore: (
        call: RuntimeDomainCall,
        operationId: unknown,
        input: unknown
    ) => Effect.Effect<
        RuntimeVolumeSnapshotOperationEnvelope,
        RuntimeVolumeSnapshotsInvalidArgumentError | RuntimeDomainError,
        RuntimeDomainGateway | NodeState
    >
    readonly delete: (
        call: RuntimeDomainCall,
        operationId: unknown
    ) => Effect.Effect<
        RuntimeVolumeSnapshotDelete,
        RuntimeVolumeSnapshotsInvalidArgumentError | RuntimeDomainError,
        RuntimeDomainGateway | NodeState
    >
}

export class RuntimeVolumeSnapshotsServiceImpl implements RuntimeVolumeSnapshotsServiceShape {
    list(
        call: RuntimeDomainCall,
        query: unknown
    ): ReturnType<RuntimeVolumeSnapshotsServiceShape['list']> {
        return Effect.gen(function* () {
            const parsed = runtimeVolumeSnapshotsListQuerySchema.safeParse(
                query ?? {}
            )
            if (!parsed.success) {
                return yield* Effect.fail(
                    new RuntimeVolumeSnapshotsInvalidArgumentError(
                        'invalid_query',
                        'Volume snapshot list query is invalid'
                    )
                )
            }
            const gateway = yield* RuntimeDomainGateway
            return yield* gateway.requestDomainJson(call, 'runtime', {
                path: '/app/v1/runtime/volume-snapshots',
                scopes: ['storage.read'],
                schema: runtimeVolumeSnapshotsListSchema,
                query: {
                    limit: parsed.data.limit,
                    ...(parsed.data.cursor === undefined
                        ? {}
                        : { cursor: parsed.data.cursor }),
                    ...(parsed.data.volumeName === undefined
                        ? {}
                        : { volumeName: parsed.data.volumeName }),
                    ...(parsed.data.provider === undefined
                        ? {}
                        : { provider: parsed.data.provider }),
                    ...(parsed.data.status === undefined
                        ? {}
                        : { status: parsed.data.status }),
                },
            })
        })
    }

    backup(
        call: RuntimeDomainCall,
        input: unknown
    ): ReturnType<RuntimeVolumeSnapshotsServiceShape['backup']> {
        return Effect.gen(function* () {
            const parsed =
                runtimeVolumeSnapshotBackupInputSchema.safeParse(input)
            if (!parsed.success) {
                return yield* Effect.fail(
                    new RuntimeVolumeSnapshotsInvalidArgumentError(
                        'invalid_backup_input',
                        'Volume backup request is invalid'
                    )
                )
            }
            const gateway = yield* RuntimeDomainGateway
            return yield* gateway.requestDomainJson(call, 'runtime', {
                path: '/app/v1/runtime/volume-snapshots',
                method: 'POST',
                scopes: ['storage.write'],
                schema: runtimeVolumeSnapshotOperationEnvelopeSchema,
                body: parsed.data,
            })
        })
    }

    restore(
        call: RuntimeDomainCall,
        operationId: unknown,
        input: unknown
    ): ReturnType<RuntimeVolumeSnapshotsServiceShape['restore']> {
        return Effect.gen(function* () {
            const params =
                runtimeVolumeSnapshotOperationIdParamsSchema.safeParse({
                    operationId,
                })
            if (!params.success) {
                return yield* Effect.fail(
                    new RuntimeVolumeSnapshotsInvalidArgumentError(
                        'invalid_operation_id',
                        'Volume snapshot operation id is invalid'
                    )
                )
            }
            const parsed =
                runtimeVolumeSnapshotRestoreInputSchema.safeParse(input)
            if (!parsed.success) {
                return yield* Effect.fail(
                    new RuntimeVolumeSnapshotsInvalidArgumentError(
                        'invalid_restore_input',
                        'Volume restore request is invalid'
                    )
                )
            }
            const gateway = yield* RuntimeDomainGateway
            return yield* gateway.requestDomainJson(call, 'runtime', {
                path: `/app/v1/runtime/volume-snapshots/${encodeURIComponent(params.data.operationId)}/restore`,
                method: 'POST',
                scopes: ['storage.write'],
                schema: runtimeVolumeSnapshotOperationEnvelopeSchema,
                body: parsed.data,
            })
        })
    }

    delete(
        call: RuntimeDomainCall,
        operationId: unknown
    ): ReturnType<RuntimeVolumeSnapshotsServiceShape['delete']> {
        return Effect.gen(function* () {
            const params =
                runtimeVolumeSnapshotOperationIdParamsSchema.safeParse({
                    operationId,
                })
            if (!params.success) {
                return yield* Effect.fail(
                    new RuntimeVolumeSnapshotsInvalidArgumentError(
                        'invalid_operation_id',
                        'Volume snapshot operation id is invalid'
                    )
                )
            }
            const gateway = yield* RuntimeDomainGateway
            return yield* gateway.requestDomainJson(call, 'runtime', {
                path: `/app/v1/runtime/volume-snapshots/${encodeURIComponent(params.data.operationId)}`,
                method: 'DELETE',
                scopes: ['storage.write'],
                schema: runtimeVolumeSnapshotDeleteSchema,
            })
        })
    }
}

/** Node-agent volume snapshot service: delegates to runtime-tier with signed delegation. */
export class RuntimeVolumeSnapshotsService extends Context.Service<
    RuntimeVolumeSnapshotsService,
    RuntimeVolumeSnapshotsServiceShape
>()('node-agent/RuntimeVolumeSnapshotsService') {
    static readonly live = RuntimeVolumeSnapshotsServiceImpl
}
