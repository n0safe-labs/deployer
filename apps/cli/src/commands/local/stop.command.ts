import { Injectable } from '@nestjs/common'
import { Effect } from 'effect'
import z from 'zod/v4'

import { LifecycleService } from '../../local/lifecycle/lifecycle.service'
import { Command, Option } from '../../runtime/command/effect-command'
import { CommandUsageError } from '../../runtime/output-errors/errors'
import { CliCommand, globalOptions } from '../cli-command'

import type { BackupGate } from '../../local/lifecycle/backup-gate'
import type { ComposeStack } from '../../local/lifecycle/compose-stack'
import type { OrchestratorClient } from '../../local/clients/orchestrator-client'
import type { CommandResult } from '../../runtime/output-errors/cli-output'
import type { DeploymentMode } from '../../runtime/config/deployment-mode'
import type { CommandError } from '../../runtime/command/effect-command'

const stopInput = z.object({
    args: z.array(z.string()).max(0),
    options: globalOptions.extend({
        purge: z.boolean().default(false),
    }),
})

type LifecycleRequirements =
    | LifecycleService
    | ComposeStack
    | BackupGate
    | OrchestratorClient
    | DeploymentMode
type StopRequirements = LifecycleRequirements

@Command({
    name: 'stop',
    description: 'Stop this node, optionally purging platform volumes',
})
@Injectable()
export class StopCommand extends CliCommand<StopRequirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<{ stopped: boolean; purged: boolean }>,
        CommandError,
        StopRequirements
    > {
        return Effect.gen(function* () {
            const parsed = stopInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const lifecycle = yield* LifecycleService
            return yield* lifecycle.stop({ purge: parsed.data.options.purge })
        }).pipe(Effect.withSpan('cli.stop.command'))
    }

    @Option({
        flags: '--purge',
        description: 'Also remove the platform volumes (destructive)',
    })
    parsePurge(): boolean {
        return true
    }
}
