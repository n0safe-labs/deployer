import { Context, Effect, Result } from 'effect'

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

import { BackupsClientsPort } from '../../backups.clients.port'

import { BackupScheduleService } from '../backup-schedule/backup-schedule.service'

/** A safe sentence for the ledger; a domain error's public message wins. */
function errorText(cause: unknown): string {
    if (typeof cause === 'object' && cause !== null) {
        const publicMessage = (cause as { readonly publicMessage?: unknown })
            .publicMessage
        if (typeof publicMessage === 'function') {
            const message: unknown = (publicMessage as () => unknown).call(
                cause
            )
            if (typeof message === 'string' && message.trim() !== '') {
                return message.trim().slice(0, 1_000)
            }
        }
        const message = (cause as { readonly message?: unknown }).message
        if (typeof message === 'string' && message.trim() !== '') {
            return message.trim().slice(0, 1_000)
        }
    }
    if (cause instanceof Error && cause.message.trim() !== '') {
        return cause.message.trim().slice(0, 1_000)
    }
    return String(cause).slice(0, 1_000)
}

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
            const runtime = clients.bindEffect(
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
            const ledger = yield* BackupScheduleService
            const runtime = clients.bindEffect(
                'runtime',
                platformDbBackupContract
            )

            // A manual dump shares the scheduler's ledger, so the schedule
            // panel can answer "what did the control plane try" without
            // treating the runtime's archive list as an attempt history.
            const run = yield* ledger.recordManualStart()
            const attempted = yield* Effect.result(runtime.create({}))
            if (Result.isFailure(attempted)) {
                yield* ledger
                    .recordManualFailure(run.id, errorText(attempted.failure))
                    .pipe(
                        Effect.catchCause((cause) =>
                            Effect.logWarning(
                                `The manual platform backup failure could not be recorded: ${String(cause)}`
                            )
                        )
                    )
                return yield* Effect.fail(attempted.failure)
            }

            const backup = attempted.success
            yield* ledger
                .recordManualCompletion(run.id, {
                    backupId: backup.id,
                    sizeBytes: backup.sizeBytes,
                    sha256: backup.sha256,
                })
                .pipe(
                    Effect.catchCause((cause) =>
                        Effect.logWarning(
                            `The manual platform backup success could not be recorded: ${String(cause)}`
                        )
                    )
                )
            return toItem(backup)
        })
    }

    download(backupId: string) {
        return Effect.gen(function* () {
            const clients = yield* BackupsClientsPort
            const runtime = clients.bindEffect(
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
            const runtime = clients.bindEffect(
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
            const runtime = clients.bindEffect(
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
            const runtime = clients.bindEffect(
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
            const runtime = clients.bindEffect(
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
