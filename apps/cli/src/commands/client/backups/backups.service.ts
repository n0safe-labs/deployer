import { Context, Effect } from 'effect'

import type {
    BackupsDrillResult,
    BackupsItem,
    BackupsList,
    BackupsRestoreResult,
} from '@deployer/bff-contracts'

import { BffClient } from '../../../client/bff-client'
import { CliError } from '../../../runtime/output-errors/errors'

import type { CredentialStore } from '../../../client/credential-store'
import type { CommandError } from '../../../runtime/command/effect-command'
import type { CommandResult } from '../../../runtime/output-errors/cli-output'

export type BackupsCommandServiceShape = {
    readonly list: () => Effect.Effect<
        CommandResult<BackupsList>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly create: () => Effect.Effect<
        CommandResult<BackupsItem>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly restore: (
        backupId: string,
        confirm: boolean
    ) => Effect.Effect<
        CommandResult<BackupsRestoreResult>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly drill: (
        backupId: string
    ) => Effect.Effect<
        CommandResult<BackupsDrillResult>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly copy: (
        backupId: string
    ) => Effect.Effect<
        CommandResult<{ readonly message: string }>,
        CommandError,
        BffClient | CredentialStore
    >
    readonly remove: (
        backupId: string
    ) => Effect.Effect<
        CommandResult<{ readonly success: boolean; readonly message: string }>,
        CommandError,
        BffClient | CredentialStore
    >
}

class BackupsCommandServiceImpl implements BackupsCommandServiceShape {
    list(): ReturnType<BackupsCommandServiceShape['list']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const backups = yield* client.backups.list({})
            return {
                data: backups,
                human: renderBackups(backups),
            }
        }).pipe(Effect.withSpan('cli.backups.list'))
    }

    create(): ReturnType<BackupsCommandServiceShape['create']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const backup = yield* client.backups.create({})
            return {
                data: backup,
                human: `Created backup ${backup.id} (${backup.status}).`,
            }
        }).pipe(Effect.withSpan('cli.backups.create'))
    }

    restore(
        backupId: string,
        confirm: boolean
    ): ReturnType<BackupsCommandServiceShape['restore']> {
        return Effect.gen(function* () {
            if (!confirm) {
                return yield* new CliError({
                    code: 'RESTORE_NOT_CONFIRMED',
                    exitCode: 2,
                    reason: 'restoring overwrites the platform database and needs explicit confirmation',
                    hint: 'Re-run with --yes after checking the backup id.',
                })
            }
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const result = yield* client.backups.restore({
                params: { backupId },
                body: { confirm: true },
            })
            return {
                data: result,
                human: `${result.backupId}  restored ${result.database} at ${result.restoredAt}\n${result.message}`,
            }
        }).pipe(Effect.withSpan('cli.backups.restore'))
    }

    drill(backupId: string): ReturnType<BackupsCommandServiceShape['drill']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const result = yield* client.backups.drill({
                params: { backupId },
            })
            return {
                data: result,
                human: `${result.backup.id}  drill ${result.drill.status}\n${result.message}`,
            }
        }).pipe(Effect.withSpan('cli.backups.drill'))
    }

    copy(backupId: string): ReturnType<BackupsCommandServiceShape['copy']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const result = yield* client.backups.copy({
                params: { backupId },
            })
            return {
                data: { message: result.message },
                human: result.message,
            }
        }).pipe(Effect.withSpan('cli.backups.copy'))
    }

    remove(backupId: string): ReturnType<BackupsCommandServiceShape['remove']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const result = yield* client.backups.delete({
                params: { backupId },
            })
            return {
                data: result,
                human: result.message,
            }
        }).pipe(Effect.withSpan('cli.backups.delete'))
    }
}

function renderBackups(list: BackupsList): string {
    if (list.backups.length === 0) return 'No backups.'
    const lines = list.backups.map(
        (backup) =>
            `${backup.id}  ${backup.status}  ${String(backup.sizeBytes)}B  ${backup.database}  ${backup.createdAt}  ${backup.source}`
    )
    lines.push(
        `Retention: ${String(list.retentionKeep)}  total: ${String(list.totalSizeBytes)}B`
    )
    return lines.join('\n')
}

export class BackupsCommandService extends Context.Service<
    BackupsCommandService,
    BackupsCommandServiceShape
>()('cli/commands/BackupsCommandService') {
    static readonly live = BackupsCommandServiceImpl
}
