import { createInterface } from 'node:readline/promises'

import { Injectable } from '@nestjs/common'
import { Effect } from 'effect'
import z from 'zod/v4'

import {
    Command,
    Option,
    SubCommand,
} from '../../../runtime/command/effect-command'
import {
    CliError,
    CommandUsageError,
} from '../../../runtime/output-errors/errors'
import { CliCommand, globalOptions } from '../../cli-command'

import { DeclarativeCommandService } from './declarative.service'

import type { DeclarativePlanView } from './declarative.service'
import type {
    DeclarativeApplyView,
    DeclarativeDriftView,
    DeclarativeHistoryView,
} from './declarative.service'
import type { BffClient } from '../../../client/bff-client'
import type { CredentialStore } from '../../../client/credential-store'
import type { CommandResult } from '../../../runtime/output-errors/cli-output'
import type { CommandError } from '../../../runtime/command/effect-command'

type Requirements = DeclarativeCommandService | BffClient | CredentialStore

const planInput = z.object({
    args: z.array(z.string()).max(0),
    options: globalOptions.extend({
        file: z.string().trim().min(1).default('deployer.yaml'),
        project: z.string().trim().min(1),
        environment: z.string().trim().min(1).max(80).optional(),
    }),
})

const applyInput = z.object({
    args: z.array(z.string()).max(0),
    options: globalOptions.extend({
        file: z.string().trim().min(1).default('deployer.yaml'),
        project: z.string().trim().min(1),
        environment: z.string().trim().min(1).max(80).optional(),
        planHash: z.string().trim().min(1).optional(),
    }),
})

const driftInput = z.object({
    args: z.array(z.string()).max(0),
    options: globalOptions.extend({
        project: z.string().trim().min(1),
    }),
})

const historyInput = z.object({
    args: z.array(z.string()).max(0),
    options: globalOptions.extend({
        project: z.string().trim().min(1),
        limit: z.coerce.number().int().min(1).max(100).default(20),
        offset: z.coerce.number().int().min(0).default(0),
        operation: z.enum(['plan', 'apply']).optional(),
    }),
})

async function confirmDeclarativePlan(
    plan: DeclarativePlanView
): Promise<boolean> {
    if (!process.stdin.isTTY) {
        throw new CliError({
            code: 'CONFIRMATION_REQUIRED',
            exitCode: 1,
            reason: 'apply needs confirmation, but stdin is not interactive',
            hint: 'Re-run with --yes (or run `deployer plan` first and pass --plan-hash).',
        })
    }
    const readline = createInterface({
        input: process.stdin,
        output: process.stderr,
    })
    try {
        const answer = await readline.question(
            `Apply plan ${plan.planHash} (${String(plan.summary.create)} create, ${String(plan.summary.update)} update, ${String(plan.summary.remove)} remove)? [y/N] `
        )
        return /^y(es)?$/i.test(answer.trim())
    } finally {
        readline.close()
    }
}

@SubCommand({
    name: 'plan',
    description:
        'Diff deployer.yaml against live state for one project (no writes)',
})
@Injectable()
export class DeclarativePlanCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<DeclarativePlanView>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = planInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const service = yield* DeclarativeCommandService
            return yield* service.plan({
                file: parsed.data.options.file,
                project: parsed.data.options.project,
                ...(parsed.data.options.environment === undefined
                    ? {}
                    : { environment: parsed.data.options.environment }),
            })
        }).pipe(Effect.withSpan('cli.declarative.plan.command'))
    }

    @Option({
        flags: '-f, --file <path>',
        description: 'deployer.yaml path (default deployer.yaml)',
    })
    parseFile(value: string): string {
        return value
    }

    @Option({
        flags: '--project <uuid|name>',
        description: 'Project to plan against (UUID or exact name)',
    })
    parseProject(value: string): string {
        return value
    }

    @Option({
        flags: '--environment <name>',
        description: 'Project environment name used for preview resolution',
    })
    parseEnvironment(value: string): string {
        return value
    }
}

@SubCommand({
    name: 'apply',
    description:
        'Apply deployer.yaml to one project; refuses a stale plan hash',
})
@Injectable()
export class DeclarativeApplyCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<DeclarativeApplyView>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = applyInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const service = yield* DeclarativeCommandService
            return yield* service.apply({
                file: parsed.data.options.file,
                project: parsed.data.options.project,
                yes: parsed.data.options.yes,
                confirm: confirmDeclarativePlan,
                ...(parsed.data.options.environment === undefined
                    ? {}
                    : { environment: parsed.data.options.environment }),
                ...(parsed.data.options.planHash === undefined
                    ? {}
                    : { planHash: parsed.data.options.planHash }),
            })
        }).pipe(Effect.withSpan('cli.declarative.apply.command'))
    }

    @Option({
        flags: '-f, --file <path>',
        description: 'deployer.yaml path (default deployer.yaml)',
    })
    parseFile(value: string): string {
        return value
    }

    @Option({
        flags: '--project <uuid|name>',
        description: 'Project to apply to (UUID or exact name)',
    })
    parseProject(value: string): string {
        return value
    }

    @Option({
        flags: '--environment <name>',
        description: 'Project environment name used for preview resolution',
    })
    parseEnvironment(value: string): string {
        return value
    }

    @Option({
        flags: '--plan-hash <hash>',
        description:
            'Hash of an already-approved plan; without it, apply plans first and asks for confirmation',
    })
    parsePlanHash(value: string): string {
        return value
    }
}

@SubCommand({
    name: 'drift',
    description: 'Show drift between live state and the applied document',
})
@Injectable()
export class DeclarativeDriftCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<DeclarativeDriftView>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = driftInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const service = yield* DeclarativeCommandService
            return yield* service.drift({
                project: parsed.data.options.project,
            })
        }).pipe(Effect.withSpan('cli.declarative.drift.command'))
    }

    @Option({
        flags: '--project <uuid|name>',
        description: 'Project to inspect (UUID or exact name)',
    })
    parseProject(value: string): string {
        return value
    }
}

@SubCommand({
    name: 'history',
    description: 'List the durable declarative plan/apply history',
})
@Injectable()
export class DeclarativeHistoryCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<DeclarativeHistoryView>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = historyInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const service = yield* DeclarativeCommandService
            return yield* service.history({
                project: parsed.data.options.project,
                limit: parsed.data.options.limit,
                offset: parsed.data.options.offset,
                ...(parsed.data.options.operation === undefined
                    ? {}
                    : { operation: parsed.data.options.operation }),
            })
        }).pipe(Effect.withSpan('cli.declarative.history.command'))
    }

    @Option({
        flags: '--project <uuid|name>',
        description: 'Project whose history to list (UUID or exact name)',
    })
    parseProject(value: string): string {
        return value
    }

    @Option({
        flags: '--limit <count>',
        description: 'Page size (1-100, default 20)',
    })
    parseLimit(value: string): string {
        return value
    }

    @Option({
        flags: '--offset <count>',
        description: 'Rows to skip (default 0)',
    })
    parseOffset(value: string): string {
        return value
    }

    @Option({
        flags: '--operation <operation>',
        description: 'Only this operation: plan or apply',
    })
    parseOperation(value: string): string {
        return value
    }
}

@Command({
    name: 'deployer',
    description:
        'Declarative deployer.yaml: plan, apply, drift and history for one project',
    subCommands: [
        DeclarativePlanCommand,
        DeclarativeApplyCommand,
        DeclarativeDriftCommand,
        DeclarativeHistoryCommand,
    ],
})
@Injectable()
export class DeclarativeCommand extends CliCommand {
    execute(): Effect.Effect<CommandResult<never>, CommandUsageError> {
        return Effect.fail(
            new CommandUsageError([
                {
                    path: ['command'],
                    message:
                        'choose `deployer plan`, `deployer apply`, `deployer drift` or `deployer history`',
                },
            ])
        )
    }
}
