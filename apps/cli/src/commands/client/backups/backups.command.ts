import { Injectable } from '@nestjs/common'
import { Effect } from 'effect'
import z from 'zod/v4'

import type {
    BackupsDrillResult,
    BackupsItem,
    BackupsList,
    BackupsRestoreResult,
} from '@deployer/bff-contracts'

import { Command, SubCommand } from '../../../runtime/command/effect-command'
import { CommandUsageError } from '../../../runtime/output-errors/errors'
import { CliCommand, globalOptions } from '../../cli-command'

import { BackupsCommandService } from './backups.service'

import type { BffClient } from '../../../client/bff-client'
import type { CredentialStore } from '../../../client/credential-store'
import type { CommandResult } from '../../../runtime/output-errors/cli-output'
import type { CommandError } from '../../../runtime/command/effect-command'

type Requirements = BackupsCommandService | BffClient | CredentialStore

const noArgs = z.object({
    args: z.array(z.string()).max(0),
    options: globalOptions,
})

const idInput = z.object({
    args: z.array(z.string()).length(1),
    options: globalOptions,
})

@SubCommand({
    name: 'list',
    description: 'List platform backups with retention and copy state',
})
@Injectable()
export class BackupsListCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<CommandResult<BackupsList>, CommandError, Requirements> {
        return Effect.gen(function* () {
            const parsed = noArgs.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const service = yield* BackupsCommandService
            return yield* service.list()
        }).pipe(Effect.withSpan('cli.backups.list.command'))
    }
}

@SubCommand({
    name: 'create',
    description: 'Start a platform backup now',
})
@Injectable()
export class BackupsCreateCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<CommandResult<BackupsItem>, CommandError, Requirements> {
        return Effect.gen(function* () {
            const parsed = noArgs.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const service = yield* BackupsCommandService
            return yield* service.create()
        }).pipe(Effect.withSpan('cli.backups.create.command'))
    }
}

@SubCommand({
    name: 'restore',
    description: 'Restore a backup into the platform database (requires --yes)',
})
@Injectable()
export class BackupsRestoreCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<BackupsRestoreResult>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = idInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const [backupId] = parsed.data.args
            if (backupId === undefined) {
                return yield* new CommandUsageError([
                    { path: ['args'], message: 'a backup id is required' },
                ])
            }
            const service = yield* BackupsCommandService
            return yield* service.restore(backupId, parsed.data.options.yes)
        }).pipe(Effect.withSpan('cli.backups.restore.command'))
    }
}

@SubCommand({
    name: 'drill',
    description: 'Restore a backup into a scratch database and check it',
})
@Injectable()
export class BackupsDrillCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<BackupsDrillResult>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = idInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const [backupId] = parsed.data.args
            if (backupId === undefined) {
                return yield* new CommandUsageError([
                    { path: ['args'], message: 'a backup id is required' },
                ])
            }
            const service = yield* BackupsCommandService
            return yield* service.drill(backupId)
        }).pipe(Effect.withSpan('cli.backups.drill.command'))
    }
}

@SubCommand({
    name: 'copy',
    description: 'Copy a backup to its remote destination',
})
@Injectable()
export class BackupsCopyCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<{ readonly message: string }>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = idInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const [backupId] = parsed.data.args
            if (backupId === undefined) {
                return yield* new CommandUsageError([
                    { path: ['args'], message: 'a backup id is required' },
                ])
            }
            const service = yield* BackupsCommandService
            return yield* service.copy(backupId)
        }).pipe(Effect.withSpan('cli.backups.copy.command'))
    }
}

@SubCommand({
    name: 'delete',
    description: 'Delete a backup archive (requires --yes)',
})
@Injectable()
export class BackupsDeleteCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<{ readonly success: boolean; readonly message: string }>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = idInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            if (!parsed.data.options.yes) {
                return yield* new CommandUsageError([
                    {
                        path: ['options', 'yes'],
                        message: 'deleting a backup needs --yes',
                    },
                ])
            }
            const [backupId] = parsed.data.args
            if (backupId === undefined) {
                return yield* new CommandUsageError([
                    { path: ['args'], message: 'a backup id is required' },
                ])
            }
            const service = yield* BackupsCommandService
            return yield* service.remove(backupId)
        }).pipe(Effect.withSpan('cli.backups.delete.command'))
    }
}

@Command({
    name: 'backups',
    description:
        'List, create, restore, drill, copy and delete platform backups',
    subCommands: [
        BackupsListCommand,
        BackupsCreateCommand,
        BackupsRestoreCommand,
        BackupsDrillCommand,
        BackupsCopyCommand,
        BackupsDeleteCommand,
    ],
})
@Injectable()
export class BackupsCommand extends CliCommand {
    execute(): Effect.Effect<CommandResult<never>, CommandUsageError> {
        return Effect.fail(
            new CommandUsageError([
                {
                    path: ['command'],
                    message:
                        'choose `backups list`, `create`, `restore`, `drill`, `copy` or `delete`',
                },
            ])
        )
    }
}
