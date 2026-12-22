import { Injectable } from '@nestjs/common'
import { Effect } from 'effect'
import z from 'zod/v4'

import { LocalSnapshotService } from '../../local/lifecycle/local-snapshot.service'
import { Command, Option } from '../../runtime/command/effect-command'
import { CommandUsageError } from '../../runtime/output-errors/errors'
import { CliCommand, globalOptions } from '../cli-command'

import type { BackupGate } from '../../local/lifecycle/backup-gate'
import type { BackupRecord } from '../../local/lifecycle/backup-gate'
import type { CommandError } from '../../runtime/command/effect-command'
import type { CommandResult } from '../../runtime/output-errors/cli-output'

const backupInput = z.object({
    args: z.array(z.string()).max(0),
    options: globalOptions.extend({
        label: z.string().min(1).optional(),
    }),
})

type BackupRequirements = LocalSnapshotService | BackupGate

@Command({
    name: 'backup',
    description:
        'Write a verified local snapshot of this node (scripts/backup.sh; no platform login)',
})
@Injectable()
export class LocalBackupCommand extends CliCommand<BackupRequirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<BackupRecord>,
        CommandError,
        BackupRequirements
    > {
        return Effect.gen(function* () {
            const parsed = backupInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const snapshots = yield* LocalSnapshotService
            return yield* snapshots.backup(
                parsed.data.options.label === undefined
                    ? {}
                    : { label: parsed.data.options.label }
            )
        }).pipe(Effect.withSpan('cli.backup.command'))
    }

    @Option({
        flags: '--label <name>',
        description: 'Label appended to the snapshot directory name',
    })
    parseLabel(value: string): string {
        return value
    }
}
