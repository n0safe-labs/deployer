import { Injectable } from '@nestjs/common'
import { Effect } from 'effect'
import z from 'zod/v4'

import type { DockerEngine } from '@deployer/docker'
import type { NodeConfigRepository } from '@deployer/node-state'

import { Command, Option } from '../../runtime/command/effect-command'
import { CommandUsageError } from '../../runtime/output-errors/errors'
import { CliCommand, globalOptions } from '../cli-command'

import { StatusCommandService } from './status.service'

import type { StatusReport } from './status.service'
import type { OrchestratorClient } from '../../local/clients/orchestrator-client'
import type { CommandResult } from '../../runtime/output-errors/cli-output'
import type { DeploymentMode } from '../../runtime/config/deployment-mode'
import type { CommandError } from '../../runtime/command/effect-command'

type StatusRequirements =
    | StatusCommandService
    | NodeConfigRepository
    | DockerEngine
    | OrchestratorClient
    | DeploymentMode

export const statusInput = z.object({
    args: z.array(z.string()).max(0),
    options: globalOptions.extend({
        wide: z.boolean().default(false),
    }),
})

type StatusOptions = z.infer<typeof statusInput>['options']

@Command({
    name: 'status',
    description: 'Show this node and the platform state',
})
@Injectable()
export class StatusCommand extends CliCommand<StatusRequirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<StatusReport>,
        CommandError,
        StatusRequirements
    > {
        return Effect.gen(function* () {
            const parsed = statusInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const service = yield* StatusCommandService
            return yield* service.run({ wide: parsed.data.options.wide })
        }).pipe(Effect.withSpan('cli.status.command'))
    }

    @Option({
        flags: '-w, --wide',
        description: 'Include the per-service health list',
    })
    parseWide(): boolean {
        return true
    }
}

export type { StatusOptions }
