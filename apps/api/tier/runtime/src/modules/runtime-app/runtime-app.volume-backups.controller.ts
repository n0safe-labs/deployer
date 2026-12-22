import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'
import { Effect } from 'effect'

import { accessDelegated, procedure } from '@deployer/nest-effect'
import type {
    RuntimeScope,
    WorkloadAssertionClaims,
} from '@deployer/runtime-app-contracts'
import {
    domainAppVolumeBackupCreateContract,
    domainAppVolumeBackupDeleteContract,
    domainAppVolumeBackupDrillContract,
    domainAppVolumeBackupGetContract,
    domainAppVolumeBackupRestoreContract,
    domainAppVolumeBackupsListContract,
    type RuntimeVolumeBackupCreateInput,
    type RuntimeVolumeBackupListQuery,
    type RuntimeVolumeBackupRestoreInput,
} from '@deployer/runtime-app-contracts/modules/volume-backups/index'

import {
    G03_DELEGATED_REASON,
    authorizeG03Request,
    bodyOf,
    paramsOf,
    queryOf,
} from './runtime-app.g03.controller-helpers'
import {
    mapRuntimeAppG03Error,
    type G03ErrorBuilders,
} from './runtime-app.g03.errors'
import { RuntimeAppVolumeBackupsService } from './runtime-app.volume-backups.service'
import type { RuntimeVolumeBackupMutationOptions } from './runtime-app.volume-backups.service'

const VOLUME_BACKUPS_READ_SCOPES = [
    'storage.read',
] as const satisfies readonly RuntimeScope[]
const VOLUME_BACKUPS_WRITE_SCOPES = [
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

function mutationOptionsOf(
    context: unknown
): RuntimeVolumeBackupMutationOptions {
    const key = headerOf(context, 'idempotency-key')
    return key === null ? {} : { idempotencyKey: key }
}

/**
 * Runtime-app volume-backup routes (H03): own workload backup/restore/list/
 * drill/delete. Every route verifies the workload assertion and scopes all
 * persistence to the workload's own organization/service/deployment.
 */
@Controller()
export class RuntimeAppVolumeBackupsController {
    @Implement(domainAppVolumeBackupsListContract)
    list() {
        return procedure(domainAppVolumeBackupsListContract)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    VOLUME_BACKUPS_READ_SCOPES
                )
                const service = yield* RuntimeAppVolumeBackupsService
                const builders = errors as unknown as G03ErrorBuilders
                const query = queryOf<RuntimeVolumeBackupListQuery>(input, {})
                return yield* service
                    .list(claims, query)
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG03Error(error, claims, builders)
                        )
                    )
            })
    }

    @Implement(domainAppVolumeBackupGetContract)
    get() {
        return procedure(domainAppVolumeBackupGetContract)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    VOLUME_BACKUPS_READ_SCOPES
                )
                const service = yield* RuntimeAppVolumeBackupsService
                const builders = errors as unknown as G03ErrorBuilders
                const params = paramsOf<{ readonly backupId?: string }>(
                    input,
                    {}
                )
                return yield* service
                    .get(claims, params.backupId ?? '')
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG03Error(error, claims, builders)
                        )
                    )
            })
    }

    @Implement(domainAppVolumeBackupCreateContract)
    create() {
        return procedure(domainAppVolumeBackupCreateContract)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    VOLUME_BACKUPS_WRITE_SCOPES
                )
                const service = yield* RuntimeAppVolumeBackupsService
                const builders = errors as unknown as G03ErrorBuilders
                const body = bodyOf(input) as RuntimeVolumeBackupCreateInput
                return yield* service
                    .create(claims, body, mutationOptionsOf(context))
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG03Error(error, claims, builders)
                        )
                    )
            })
    }

    @Implement(domainAppVolumeBackupRestoreContract)
    restore() {
        return procedure(domainAppVolumeBackupRestoreContract)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    VOLUME_BACKUPS_WRITE_SCOPES
                )
                const service = yield* RuntimeAppVolumeBackupsService
                const builders = errors as unknown as G03ErrorBuilders
                const params = paramsOf<{ readonly backupId?: string }>(
                    input,
                    {}
                )
                const body = bodyOf(input) as RuntimeVolumeBackupRestoreInput
                return yield* service
                    .restore(
                        claims,
                        params.backupId ?? '',
                        body,
                        mutationOptionsOf(context)
                    )
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG03Error(error, claims, builders)
                        )
                    )
            })
    }

    @Implement(domainAppVolumeBackupDrillContract)
    drill() {
        return procedure(domainAppVolumeBackupDrillContract)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    VOLUME_BACKUPS_WRITE_SCOPES
                )
                const service = yield* RuntimeAppVolumeBackupsService
                const builders = errors as unknown as G03ErrorBuilders
                const params = paramsOf<{ readonly backupId?: string }>(
                    input,
                    {}
                )
                return yield* service
                    .drill(
                        claims,
                        params.backupId ?? '',
                        mutationOptionsOf(context)
                    )
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG03Error(error, claims, builders)
                        )
                    )
            })
    }

    @Implement(domainAppVolumeBackupDeleteContract)
    deleteBackup() {
        return procedure(domainAppVolumeBackupDeleteContract)
            .use(accessDelegated(G03_DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors,
                    VOLUME_BACKUPS_WRITE_SCOPES
                )
                const service = yield* RuntimeAppVolumeBackupsService
                const builders = errors as unknown as G03ErrorBuilders
                const params = paramsOf<{ readonly backupId?: string }>(
                    input,
                    {}
                )
                return yield* service
                    .delete(
                        claims,
                        params.backupId ?? '',
                        mutationOptionsOf(context)
                    )
                    .pipe(
                        Effect.mapError((error) =>
                            mapRuntimeAppG03Error(error, claims, builders)
                        )
                    )
            })
    }
}

export type { WorkloadAssertionClaims }
