import { Injectable } from '@nestjs/common'
import { Effect } from 'effect'
import z from 'zod/v4'

import type { DockerEngine } from '@deployer/docker'

import { Command } from '../../runtime/command/effect-command'
import { CommandUsageError } from '../../runtime/output-errors/errors'
import { CliCommand, globalOptions } from '../cli-command'

import { DoctorCommandService } from './doctor.service'

import type { DoctorReport } from './doctor.service'
import type { CredentialStore } from '../../client/credential-store'
import type { OrchestratorClient } from '../../local/clients/orchestrator-client'
import type { CommandResult } from '../../runtime/output-errors/cli-output'
import type { DeploymentMode } from '../../runtime/config/deployment-mode'

type DoctorRequirements =
    | DoctorCommandService
    | DockerEngine
    | OrchestratorClient
    | CredentialStore
    | DeploymentMode

const doctorInput = z.object({
    args: z.array(z.string()).max(0),
    options: globalOptions,
})

@Command({
    name: 'doctor',
    description: 'Diagnose Docker, disk, orchestrator and credentials',
})
@Injectable()
export class DoctorCommand extends CliCommand<DoctorRequirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<DoctorReport>,
        CommandUsageError,
        DoctorRequirements
    > {
        return Effect.gen(function* () {
            const parsed = doctorInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const service = yield* DoctorCommandService
            return yield* service.run()
        }).pipe(Effect.withSpan('cli.doctor.command'))
    }
}
