import { Context, Effect } from 'effect'

import {
    runtimeVolumeBackupCreateInputSchema,
    runtimeVolumeBackupCreateSchema,
    runtimeVolumeBackupDeleteSchema,
    runtimeVolumeBackupDrillSchema,
    runtimeVolumeBackupIdParamsSchema,
    runtimeVolumeBackupListQuerySchema,
    runtimeVolumeBackupListSchema,
    runtimeVolumeBackupRestoreInputSchema,
    runtimeVolumeBackupRestoreSchema,
    runtimeVolumeBackupSchema,
    type RuntimeVolumeBackupDelete,
    type RuntimeVolumeBackupDrill,
    type RuntimeVolumeBackupList,
    type RuntimeVolumeBackupRestore,
} from '@deployer/runtime-app-contracts/modules/volume-backups/index'
import type {
    RuntimeVolumeBackup,
    RuntimeVolumeBackupCreate,
} from '@deployer/runtime-app-contracts/modules/volume-backups/index'

import { NodeState } from '../../node/services/node-state/node-state.service'

import {
    RuntimeDomainGateway,
    type RuntimeDomainCall,
    type RuntimeDomainError,
} from './runtime-domain-gateway.service'

export class RuntimeVolumeBackupsInvalidArgumentError extends Error {
    readonly code = 'INVALID_ARGUMENT' as const

    constructor(
        readonly reason: string,
        message: string
    ) {
        super(message)
        this.name = 'RuntimeVolumeBackupsInvalidArgumentError'
    }
}

export type RuntimeVolumeBackupsServiceShape = {
    readonly list: (
        call: RuntimeDomainCall,
        input: unknown
    ) => Effect.Effect<
        RuntimeVolumeBackupList,
        RuntimeVolumeBackupsInvalidArgumentError | RuntimeDomainError,
        RuntimeDomainGateway | NodeState
    >
    readonly get: (
        call: RuntimeDomainCall,
        backupId: string
    ) => Effect.Effect<
        RuntimeVolumeBackup,
        RuntimeVolumeBackupsInvalidArgumentError | RuntimeDomainError,
        RuntimeDomainGateway | NodeState
    >
    readonly create: (
        call: RuntimeDomainCall,
        input: unknown
    ) => Effect.Effect<
        RuntimeVolumeBackupCreate,
        RuntimeVolumeBackupsInvalidArgumentError | RuntimeDomainError,
        RuntimeDomainGateway | NodeState
    >
    readonly restore: (
        call: RuntimeDomainCall,
        backupId: string,
        input: unknown
    ) => Effect.Effect<
        RuntimeVolumeBackupRestore,
        RuntimeVolumeBackupsInvalidArgumentError | RuntimeDomainError,
        RuntimeDomainGateway | NodeState
    >
    readonly drill: (
        call: RuntimeDomainCall,
        backupId: string
    ) => Effect.Effect<
        RuntimeVolumeBackupDrill,
        RuntimeVolumeBackupsInvalidArgumentError | RuntimeDomainError,
        RuntimeDomainGateway | NodeState
    >
    readonly delete: (
        call: RuntimeDomainCall,
        backupId: string
    ) => Effect.Effect<
        RuntimeVolumeBackupDelete,
        RuntimeVolumeBackupsInvalidArgumentError | RuntimeDomainError,
        RuntimeDomainGateway | NodeState
    >
}

function parseBackupId(
    backupId: unknown
): Effect.Effect<
    { readonly backupId: string },
    RuntimeVolumeBackupsInvalidArgumentError
> {
    const parsed = runtimeVolumeBackupIdParamsSchema.safeParse({ backupId })
    if (!parsed.success) {
        return Effect.fail(
            new RuntimeVolumeBackupsInvalidArgumentError(
                'invalid_backup_id',
                'Volume backup id is invalid'
            )
        )
    }
    return Effect.succeed(parsed.data)
}

const DOMAIN_BASE = '/app/v1/runtime/storage/volume-backups'

export class RuntimeVolumeBackupsServiceImpl implements RuntimeVolumeBackupsServiceShape {
    list(
        call: RuntimeDomainCall,
        input: unknown
    ): ReturnType<RuntimeVolumeBackupsServiceShape['list']> {
        const parsed = runtimeVolumeBackupListQuerySchema.safeParse(input ?? {})
        if (!parsed.success) {
            return Effect.fail(
                new RuntimeVolumeBackupsInvalidArgumentError(
                    'invalid_backup_input',
                    'Volume backup list query is invalid'
                )
            )
        }
        return Effect.gen(function* () {
            const gateway = yield* RuntimeDomainGateway
            return yield* gateway.requestDomainJson(call, 'runtime', {
                path: DOMAIN_BASE,
                method: 'GET',
                scopes: ['storage.read'],
                schema: runtimeVolumeBackupListSchema,
                query: {
                    limit: parsed.data.limit,
                    cursor: parsed.data.cursor,
                    volumeName: parsed.data.volumeName,
                },
            })
        })
    }

    get(
        call: RuntimeDomainCall,
        backupId: string
    ): ReturnType<RuntimeVolumeBackupsServiceShape['get']> {
        return Effect.gen(function* () {
            const parsed = yield* parseBackupId(backupId)
            const gateway = yield* RuntimeDomainGateway
            return yield* gateway.requestDomainJson(call, 'runtime', {
                path: `${DOMAIN_BASE}/${encodeURIComponent(parsed.backupId)}`,
                method: 'GET',
                scopes: ['storage.read'],
                schema: runtimeVolumeBackupSchema,
            })
        })
    }

    create(
        call: RuntimeDomainCall,
        input: unknown
    ): ReturnType<RuntimeVolumeBackupsServiceShape['create']> {
        const parsed = runtimeVolumeBackupCreateInputSchema.safeParse(input)
        if (!parsed.success) {
            return Effect.fail(
                new RuntimeVolumeBackupsInvalidArgumentError(
                    'invalid_backup_input',
                    'Volume backup request is invalid'
                )
            )
        }
        return Effect.gen(function* () {
            const gateway = yield* RuntimeDomainGateway
            return yield* gateway.requestDomainJson(call, 'runtime', {
                path: DOMAIN_BASE,
                method: 'POST',
                scopes: ['storage.write'],
                schema: runtimeVolumeBackupCreateSchema,
                body: parsed.data,
            })
        })
    }

    restore(
        call: RuntimeDomainCall,
        backupId: string,
        input: unknown
    ): ReturnType<RuntimeVolumeBackupsServiceShape['restore']> {
        return Effect.gen(function* () {
            const parsedId = yield* parseBackupId(backupId)
            const parsedBody =
                runtimeVolumeBackupRestoreInputSchema.safeParse(input)
            if (!parsedBody.success) {
                return yield* Effect.fail(
                    new RuntimeVolumeBackupsInvalidArgumentError(
                        'invalid_backup_input',
                        'Volume backup restore request is invalid'
                    )
                )
            }
            const gateway = yield* RuntimeDomainGateway
            return yield* gateway.requestDomainJson(call, 'runtime', {
                path: `${DOMAIN_BASE}/${encodeURIComponent(parsedId.backupId)}/restore`,
                method: 'POST',
                scopes: ['storage.write'],
                schema: runtimeVolumeBackupRestoreSchema,
                body: parsedBody.data,
            })
        })
    }

    drill(
        call: RuntimeDomainCall,
        backupId: string
    ): ReturnType<RuntimeVolumeBackupsServiceShape['drill']> {
        return Effect.gen(function* () {
            const parsedId = yield* parseBackupId(backupId)
            const gateway = yield* RuntimeDomainGateway
            return yield* gateway.requestDomainJson(call, 'runtime', {
                path: `${DOMAIN_BASE}/${encodeURIComponent(parsedId.backupId)}/drill`,
                method: 'POST',
                scopes: ['storage.write'],
                schema: runtimeVolumeBackupDrillSchema,
            })
        })
    }

    delete(
        call: RuntimeDomainCall,
        backupId: string
    ): ReturnType<RuntimeVolumeBackupsServiceShape['delete']> {
        return Effect.gen(function* () {
            const parsedId = yield* parseBackupId(backupId)
            const gateway = yield* RuntimeDomainGateway
            return yield* gateway.requestDomainJson(call, 'runtime', {
                path: `${DOMAIN_BASE}/${encodeURIComponent(parsedId.backupId)}`,
                method: 'DELETE',
                scopes: ['storage.write'],
                schema: runtimeVolumeBackupDeleteSchema,
            })
        })
    }
}

export class RuntimeVolumeBackupsService extends Context.Service<
    RuntimeVolumeBackupsService,
    RuntimeVolumeBackupsServiceShape
>()('node-agent/RuntimeVolumeBackupsService') {
    static readonly live = RuntimeVolumeBackupsServiceImpl
}
