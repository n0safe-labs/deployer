import { Injectable } from '@nestjs/common'
import { Effect } from 'effect'
import z from 'zod/v4'

import { InstallerService } from '../../local/install/installer.service'
import { Command, Option } from '../../runtime/command/effect-command'
import { CommandUsageError } from '../../runtime/output-errors/errors'
import { CliCommand, globalOptions } from '../cli-command'

import type { InstallPreflight } from '../../local/install/install-preflight'
import type { InstallReport } from '../../local/install/installer.service'
import type { CommandError } from '../../runtime/command/effect-command'
import type { CommandResult } from '../../runtime/output-errors/cli-output'

const installInput = z.object({
    args: z.array(z.string()).max(0),
    options: globalOptions.extend({
        force: z.boolean().default(false),
        check: z.boolean().default(false),
        wait: z.boolean().default(true),
        build: z.boolean().default(false),
        runtime: z.boolean().default(true),
        project: z.string().min(1).optional(),
    }),
})

type InstallRequirements = InstallerService | InstallPreflight

@Command({
    name: 'install',
    description:
        'Install this node: host preflight, deployment env, then the full Compose profile and setup claim URL',
})
@Injectable()
export class InstallCommand extends CliCommand<InstallRequirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<InstallReport>,
        CommandError,
        InstallRequirements
    > {
        return Effect.gen(function* () {
            const parsed = installInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const installer = yield* InstallerService
            const input = parsed.data.options
            return yield* installer.install({
                force: input.force,
                check: input.check,
                wait: input.wait,
                build: input.build,
                runtime: input.runtime,
                ...(input.project === undefined
                    ? {}
                    : { project: input.project }),
                ...(input.setupUrl === undefined
                    ? {}
                    : { setupUrl: input.setupUrl }),
            })
        }).pipe(Effect.withSpan('cli.install.command'))
    }

    @Option({
        flags: '--force',
        description:
            'Re-run a completed install (never rotates secrets or deletes volumes)',
    })
    parseForce(): boolean {
        return true
    }

    @Option({
        flags: '--check',
        description:
            'Preflight, env and Compose validation only (nothing is started)',
    })
    parseCheck(): boolean {
        return true
    }

    @Option({
        flags: '--no-wait',
        description:
            'Start and print the claim URL without waiting for health/dashboard',
    })
    parseNoWait(): boolean {
        return false
    }

    @Option({
        flags: '--build',
        description: 'Build the Compose images before starting',
    })
    parseBuild(): boolean {
        return true
    }

    @Option({
        flags: '--no-runtime',
        description:
            'Leave the workload runtime socket door disabled in the deployment env',
    })
    parseNoRuntime(): boolean {
        return false
    }

    @Option({
        flags: '--project <name>',
        description:
            'Compose project name (written to the deployment env file)',
    })
    parseProject(value: string): string {
        return value
    }
}
