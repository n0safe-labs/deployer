import { Injectable } from '@nestjs/common'
import { Effect } from 'effect'
import z from 'zod/v4'

import { LocalSnapshotService } from '../../local/local-snapshot.service'
import { Command } from '../../runtime/effect-command'
import { CommandUsageError } from '../../runtime/errors'
import { CliCommand, globalOptions } from '../cli-command'

import type { SnapshotDrillResult } from '../../local/local-snapshot.service'
import type { CommandResult } from '../../runtime/cli-output'
import type { CommandError } from '../../runtime/effect-command'

const drillInput = z.object({
    args: z.array(z.string()).max(1),
    options: globalOptions,
})

type DrillRequirements = LocalSnapshotService

@Command({
    name: 'drill',
    description:
        'Restore a local snapshot into a scratch Postgres and check its schema (no platform login)',
})
@Injectable()
export class LocalDrillCommand extends CliCommand<DrillRequirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<SnapshotDrillResult>,
        CommandError,
        DrillRequirements
    > {
        return Effect.gen(function* () {
            const parsed = drillInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const snapshots = yield* LocalSnapshotService
            const snapshot = parsed.data.args[0]
            return yield* snapshots.drill(
                snapshot === undefined ? {} : { snapshot }
            )
        }).pipe(Effect.withSpan('cli.drill.command'))
    }
}
