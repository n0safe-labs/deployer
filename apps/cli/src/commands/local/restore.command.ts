import { Injectable } from '@nestjs/common'
import { Effect } from 'effect'
import z from 'zod/v4'

import { LocalSnapshotService } from '../../local/lifecycle/local-snapshot.service'
import { Command, Option } from '../../runtime/command/effect-command'
import { CommandUsageError } from '../../runtime/output-errors/errors'
import { CliCommand, globalOptions } from '../cli-command'

import type { SnapshotRestoreResult } from '../../local/lifecycle/local-snapshot.service'
import type { CommandError } from '../../runtime/command/effect-command'
import type { CommandResult } from '../../runtime/output-errors/cli-output'

const snapshotInput = z.object({
    args: z.array(z.string()).max(1),
    options: globalOptions.extend({
        stop: z.boolean().default(false),
        skipDrill: z.boolean().default(false),
    }),
})

type RestoreRequirements = LocalSnapshotService

@Command({
    name: 'restore',
    description:
        'Drill, schema-check and restore a local snapshot (requires --yes; no platform login)',
})
@Injectable()
export class LocalRestoreCommand extends CliCommand<RestoreRequirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<SnapshotRestoreResult>,
        CommandError,
        RestoreRequirements
    > {
        return Effect.gen(function* () {
            const parsed = snapshotInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const snapshots = yield* LocalSnapshotService
            const snapshot = parsed.data.args[0]
            return yield* snapshots.restore({
                yes: parsed.data.options.yes,
                stop: parsed.data.options.stop,
                skipDrill: parsed.data.options.skipDrill,
                ...(snapshot === undefined ? {} : { snapshot }),
            })
        }).pipe(Effect.withSpan('cli.restore.command'))
    }

    @Option({
        flags: '--stop',
        description: 'Stop the Compose stack before restoring',
    })
    parseStop(): boolean {
        return true
    }

    @Option({
        flags: '--skip-drill',
        description:
            'Skip the scratch-restore drill and schema check (unverified restore)',
    })
    parseSkipDrill(): boolean {
        return true
    }
}
