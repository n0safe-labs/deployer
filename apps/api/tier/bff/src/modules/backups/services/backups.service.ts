import { Context, Effect } from 'effect'

import type {
    BackupsDownload,
    BackupsDrillResult,
    BackupsItem,
    BackupsList,
    BackupsRestoreResult,
} from '@deployer/bff-contracts'
import {
    platformDbBackupContract,
    type PlatformDbBackup,
} from '@deployer/runtime-contracts'

import { BackupsClientsPort } from '../backups.ports'

function toItem(backup: PlatformDbBackup): BackupsItem {
    return {
        id: backup.id,
        createdAt: backup.createdAt,
        sizeBytes: backup.sizeBytes,
        database: backup.database,
        format: backup.format,
        status: backup.status,
        error: backup.error,
        sha256: backup.sha256,
        encryption: {
            status: backup.encryption.status,
            algorithm: backup.encryption.algorithm,
            version: backup.encryption.version,
            keyVersion: backup.encryption.keyVersion,
            kdfVersion: backup.encryption.kdfVersion,
        },
        lastDrill: backup.lastDrill,
        source: backup.source,
        sourceDestination: backup.sourceDestination,
        remote: backup.remote,
        secondary: backup.secondary,
    }
}

/**
 * The `/backups` screen: the runtime's platform-database backups, shaped for
 * the console.
 *
 * The runtime owns the dump, the archive volume and every refusal (role,
 * confirmation, missing/corrupt archive). This service forwards the caller's
 * credentials through the service client and adds only the screen roll-up:
 * the newest completed backup and the total size.
 */
class BackupsServiceImpl {
    list() {
        return Effect.gen(function* () {
            const clients = yield* BackupsClientsPort
            const runtime = clients.effectFor(
                'runtime',
                platformDbBackupContract
            )
            const result = yield* runtime.list({})
            const backups = result.backups
                .map(toItem)
                .sort(
                    (left, right) =>
                        Date.parse(right.createdAt) - Date.parse(left.createdAt)
                )
            const lastBackup =
                backups.find((backup) => backup.status === 'completed') ?? null
            return {
                backups,
                lastBackup,
                totalSizeBytes: backups.reduce(
                    (total, backup) => total + backup.sizeBytes,
                    0
                ),
                retentionKeep: result.retentionKeep,
                destination: result.destination,
                secondaryDestination: result.secondaryDestination,
                copyCounts: result.copyCounts,
                encryption: result.encryption,
            } satisfies BackupsList
        })
    }

    create() {
        return Effect.gen(function* () {
            const clients = yield* BackupsClientsPort
            const runtime = clients.effectFor(
                'runtime',
                platformDbBackupContract
            )
            return toItem(yield* runtime.create({}))
        })
    }

    download(backupId: string) {
        return Effect.gen(function* () {
            const clients = yield* BackupsClientsPort
            const runtime = clients.effectFor(
                'runtime',
                platformDbBackupContract
            )
            const file = yield* runtime.download({
                params: { backupId },
            })
            return file satisfies BackupsDownload
        })
    }

    restore(backupId: string, confirm: boolean) {
        return Effect.gen(function* () {
            const clients = yield* BackupsClientsPort
            const runtime = clients.effectFor(
                'runtime',
                platformDbBackupContract
            )
            return (yield* runtime.restore({
                params: { backupId },
                body: { confirm },
            })) satisfies BackupsRestoreResult
        })
    }

    copy(backupId: string) {
        return Effect.gen(function* () {
            const clients = yield* BackupsClientsPort
            const runtime = clients.effectFor(
                'runtime',
                platformDbBackupContract
            )
            const result = yield* runtime.copy({
                params: { backupId },
            })
            return {
                backup: toItem(result.backup),
                message: result.message,
            }
        })
    }

    drill(backupId: string) {
        return Effect.gen(function* () {
            const clients = yield* BackupsClientsPort
            const runtime = clients.effectFor(
                'runtime',
                platformDbBackupContract
            )
            const result = yield* runtime.drill({
                params: { backupId },
            })
            return {
                backup: toItem(result.backup),
                drill: result.drill,
                message: result.message,
            } satisfies BackupsDrillResult
        })
    }

    delete(backupId: string) {
        return Effect.gen(function* () {
            const clients = yield* BackupsClientsPort
            const runtime = clients.effectFor(
                'runtime',
                platformDbBackupContract
            )
            return yield* runtime.delete({ params: { backupId } })
        })
    }
}

export type BackupsServiceShape = BackupsServiceImpl

export class BackupsService extends Context.Service<
    BackupsService,
    BackupsServiceShape
>()('bff/BackupsService') {
    static readonly live = BackupsServiceImpl
}
