import { Injectable } from '@nestjs/common'
import { Effect } from 'effect'
import z from 'zod/v4'

import { LifecycleService } from '../../local/lifecycle/lifecycle.service'
import { ReleaseService } from '../../local/lifecycle/release.service'
import { Command, Option } from '../../runtime/command/effect-command'
import { CommandUsageError } from '../../runtime/output-errors/errors'
import { CliCommand, globalOptions } from '../cli-command'

import type { OrchestratorClient } from '../../local/clients/orchestrator-client'
import type { BackupGate } from '../../local/lifecycle/backup-gate'
import type { ComposeStack } from '../../local/lifecycle/compose-stack'
import type { CommandError } from '../../runtime/command/effect-command'
import type { DeploymentMode } from '../../runtime/config/deployment-mode'
import type { CommandResult } from '../../runtime/output-errors/cli-output'

const upgradeInput = z.object({
    args: z.array(z.string()).max(0),
    options: globalOptions.extend({
        target: z.string().min(1).optional(),
        check: z.boolean().default(false),
    }),
})

type LifecycleRequirements =
    | LifecycleService
    | ComposeStack
    | BackupGate
    | OrchestratorClient
    | DeploymentMode
    | ReleaseService
type UpgradeRequirements = LifecycleRequirements

@Command({
    name: 'upgrade',
    description: 'Upgrade this node from a release manifest',
})
@Injectable()
export class UpgradeCommand extends CliCommand<UpgradeRequirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<{ status: string; detail?: string }>,
        CommandError,
        UpgradeRequirements
    > {
        return Effect.gen(function* () {
            const parsed = upgradeInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const lifecycle = yield* LifecycleService
            const input = {
                ...(parsed.data.options.target === undefined
                    ? {}
                    : { targetVersion: parsed.data.options.target }),
                ...(parsed.data.options.imageSource === undefined
                    ? {}
                    : { imageSource: parsed.data.options.imageSource }),
            }
            return parsed.data.options.check
                ? yield* lifecycle.check(input)
                : yield* lifecycle.upgrade(input)
        }).pipe(Effect.withSpan('cli.upgrade.command'))
    }

    @Option({
        flags: '--check',
        description:
            'Resolve and print the upgrade path without changing anything',
    })
    parseCheck(): boolean {
        return true
    }

    @Option({
        flags: '--target <version>',
        description: 'Release version to upgrade to',
    })
    parseTarget(value: string): string {
        return value
    }
}
