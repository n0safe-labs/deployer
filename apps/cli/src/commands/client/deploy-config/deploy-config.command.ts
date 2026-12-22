import { createInterface } from 'node:readline/promises'

import { Injectable } from '@nestjs/common'
import { Effect } from 'effect'
import z from 'zod/v4'

import type { ApplyResult, ConfigPlan } from '@deployer/deployer-config'

import { Command, Option } from '../../../runtime/command/effect-command'
import {
    CliError,
    CommandUsageError,
} from '../../../runtime/output-errors/errors'
import { CliCommand, globalOptions } from '../../cli-command'

import { DeployConfigCommandService } from './deploy-config.service'

import type { BffClient } from '../../../client/bff-client'
import type { CredentialStore } from '../../../client/credential-store'
import type { CommandError } from '../../../runtime/command/effect-command'
import type { CommandResult } from '../../../runtime/output-errors/cli-output'

type DeployConfigRequirements =
    DeployConfigCommandService | BffClient | CredentialStore

const planInput = z.object({
    args: z.array(z.string()).max(0),
    options: globalOptions.extend({
        file: z.string().trim().min(1).default('deployer.yaml'),
        environment: z.string().trim().min(1).max(80).default('production'),
    }),
})

const applyInput = planInput

async function confirmPlan(plan: ConfigPlan): Promise<boolean> {
    if (!process.stdin.isTTY) {
        throw new CliError({
            code: 'CONFIRMATION_REQUIRED',
            exitCode: 1,
            reason: 'apply needs confirmation, but stdin is not interactive',
            hint: 'Re-run with --yes (or run `deployer plan` first and pipe the approved file).',
        })
    }
    const readline = createInterface({
        input: process.stdin,
        output: process.stderr,
    })
    try {
        const answer = await readline.question(
            `Apply ${String(plan.summary.create)} create and ${String(plan.summary.update)} update change(s)? [y/N] `
        )
        return /^y(es)?$/i.test(answer.trim())
    } finally {
        readline.close()
    }
}

@Command({
    name: 'plan',
    description:
        'Read deployer.yaml, diff it against the platform and print creates, updates, no-ops and delete candidates',
})
@Injectable()
export class DeployConfigPlanCommand extends CliCommand<DeployConfigRequirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<ConfigPlan>,
        CommandError,
        DeployConfigRequirements
    > {
        return Effect.gen(function* () {
            const parsed = planInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const service = yield* DeployConfigCommandService
            return yield* service.plan({
                file: parsed.data.options.file,
                environment: parsed.data.options.environment,
            })
        }).pipe(Effect.withSpan('cli.plan.command'))
    }

    @Option({
        flags: '-f, --file <path>',
        description: 'deployer.yaml path (default deployer.yaml)',
    })
    parseFile(value: string): string {
        return value
    }

    @Option({
        flags: '--environment <name>',
        description:
            'Environment whose service variables plan/apply targets (default production)',
    })
    parseEnvironment(value: string): string {
        return value
    }
}

@Command({
    name: 'apply',
    description:
        'Apply deployer.yaml in dependency order (projects, groups, services); never deletes',
})
@Injectable()
export class DeployConfigApplyCommand extends CliCommand<DeployConfigRequirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<ApplyResult>,
        CommandError,
        DeployConfigRequirements
    > {
        return Effect.gen(function* () {
            const parsed = applyInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const service = yield* DeployConfigCommandService
            return yield* service.apply({
                file: parsed.data.options.file,
                environment: parsed.data.options.environment,
                yes: parsed.data.options.yes,
                confirm: confirmPlan,
            })
        }).pipe(Effect.withSpan('cli.apply.command'))
    }

    @Option({
        flags: '-f, --file <path>',
        description: 'deployer.yaml path (default deployer.yaml)',
    })
    parseFile(value: string): string {
        return value
    }

    @Option({
        flags: '--environment <name>',
        description:
            'Environment whose service variables plan/apply targets (default production)',
    })
    parseEnvironment(value: string): string {
        return value
    }
}
