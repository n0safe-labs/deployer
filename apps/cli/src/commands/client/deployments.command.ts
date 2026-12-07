import { Injectable } from '@nestjs/common'
import { Effect } from 'effect'
import z from 'zod/v4'

import type {
    ReleaseList,
    ReleaseLogs,
    ReleaseStarted,
    ReleaseTriggerResult,
} from '@deployer/bff-contracts'

import { CliOutput, type CommandResult } from '../../runtime/cli-output'
import { Command, Option, SubCommand } from '../../runtime/effect-command'
import { CommandUsageError } from '../../runtime/errors'
import { CliCommand, globalOptions } from '../cli-command'

import { DeploymentsCommandService } from './deployments.service'

import type { BffClient } from '../../client/bff-client'
import type { CredentialStore } from '../../client/credential-store'
import type { CommandError } from '../../runtime/effect-command'

const deploymentStates = [
    'pending',
    'awaiting_approval',
    'queued',
    'building',
    'deploying',
    'success',
    'failed',
    'cancelled',
    'running',
] as const

const logLevels = ['debug', 'info', 'warn', 'error'] as const

const listInput = z.object({
    args: z.array(z.string()).max(0),
    options: globalOptions.extend({
        state: z.enum(deploymentStates).optional(),
        service: z.string().trim().min(1).optional(),
        project: z.string().trim().min(1).optional(),
        limit: z.coerce.number().int().min(1).max(100).default(20),
        offset: z.coerce.number().int().min(0).default(0),
    }),
})

const logsInput = z.object({
    args: z.array(z.string()).length(1),
    options: globalOptions.extend({
        follow: z.boolean().default(false),
        tail: z.coerce.number().int().min(1).max(500).default(300),
        level: z.enum(logLevels).optional(),
        phase: z.string().trim().min(1).max(128).optional(),
    }),
})

const createInput = z.object({
    args: z.array(z.string()).length(1),
    options: globalOptions.extend({
        environment: z.string().trim().min(1).max(128).optional(),
        branch: z.string().trim().min(1).max(255).optional(),
        commit: z.string().trim().min(4).max(64).optional(),
        tag: z.string().trim().min(1).max(255).optional(),
    }),
})

const rollbackInput = z.object({
    args: z.array(z.string()).min(1).max(2),
    options: globalOptions.extend({
        reason: z.string().trim().min(1).max(500).optional(),
    }),
})

type Requirements =
    DeploymentsCommandService | BffClient | CredentialStore | CliOutput

@SubCommand({
    name: 'list',
    description: 'List deployments (releases) with their state and service',
})
@Injectable()
export class DeploymentsListCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<CommandResult<ReleaseList>, CommandError, Requirements> {
        return Effect.gen(function* () {
            const parsed = listInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const service = yield* DeploymentsCommandService
            return yield* service.list({
                ...(parsed.data.options.state === undefined
                    ? {}
                    : { state: parsed.data.options.state }),
                ...(parsed.data.options.service === undefined
                    ? {}
                    : { serviceId: parsed.data.options.service }),
                ...(parsed.data.options.project === undefined
                    ? {}
                    : { projectId: parsed.data.options.project }),
                limit: parsed.data.options.limit,
                offset: parsed.data.options.offset,
            })
        }).pipe(Effect.withSpan('cli.deployments.list.command'))
    }

    @Option({
        flags: '--state <state>',
        description: `Deployment state: ${deploymentStates.join(' | ')}`,
    })
    parseState(value: string): string {
        return value
    }

    @Option({
        flags: '--service <id>',
        description: 'Only deployments of this service',
    })
    parseService(value: string): string {
        return value
    }

    @Option({
        flags: '--project <id>',
        description: 'Only deployments of this project',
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
}

@SubCommand({
    name: 'logs',
    description: 'Read or follow one deployment’s release log',
})
@Injectable()
export class DeploymentsLogsCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<ReleaseLogs | { readonly releaseId: string }>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = logsInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const [releaseId] = parsed.data.args
            if (releaseId === undefined) {
                return yield* new CommandUsageError([
                    {
                        path: ['args'],
                        message: 'a release id is required',
                    },
                ])
            }
            const service = yield* DeploymentsCommandService
            const output = yield* CliOutput
            return yield* service.logs(
                {
                    releaseId,
                    follow: parsed.data.options.follow,
                    limit: parsed.data.options.tail,
                    ...(parsed.data.options.level === undefined
                        ? {}
                        : { level: parsed.data.options.level }),
                    ...(parsed.data.options.phase === undefined
                        ? {}
                        : { phase: parsed.data.options.phase }),
                },
                output
            )
        }).pipe(Effect.withSpan('cli.deployments.logs.command'))
    }

    @Option({
        flags: '-f, --follow',
        description: 'Follow the release log as it grows',
    })
    parseFollow(): boolean {
        return true
    }

    @Option({
        flags: '--tail <count>',
        description: 'Lines to read before streaming (1-500, default 300)',
    })
    parseTail(value: string): string {
        return value
    }

    @Option({
        flags: '--level <level>',
        description: `Log level: ${logLevels.join(' | ')}`,
    })
    parseLevel(value: string): string {
        return value
    }

    @Option({
        flags: '--phase <phase>',
        description: 'Only lines from one release phase',
    })
    parsePhase(value: string): string {
        return value
    }
}

@SubCommand({
    name: 'create',
    description: 'Start a new deployment of one service',
})
@Injectable()
export class DeploymentsCreateCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<ReleaseTriggerResult>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = createInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const [serviceId] = parsed.data.args
            if (serviceId === undefined) {
                return yield* new CommandUsageError([
                    {
                        path: ['args'],
                        message: 'a service id is required',
                    },
                ])
            }
            const service = yield* DeploymentsCommandService
            return yield* service.create({
                serviceId,
                ...(parsed.data.options.environment === undefined
                    ? {}
                    : { environment: parsed.data.options.environment }),
                ...(parsed.data.options.branch === undefined
                    ? {}
                    : { branch: parsed.data.options.branch }),
                ...(parsed.data.options.commit === undefined
                    ? {}
                    : { commit: parsed.data.options.commit }),
                ...(parsed.data.options.tag === undefined
                    ? {}
                    : { tag: parsed.data.options.tag }),
            })
        }).pipe(Effect.withSpan('cli.deployments.create.command'))
    }

    @Option({
        flags: '--environment <name>',
        description: 'Application environment (name, slug or id)',
    })
    parseEnvironment(value: string): string {
        return value
    }

    @Option({
        flags: '--branch <name>',
        description: 'Git branch to deploy (git services only)',
    })
    parseBranch(value: string): string {
        return value
    }

    @Option({
        flags: '--commit <sha>',
        description: 'Git commit to deploy (git services only)',
    })
    parseCommit(value: string): string {
        return value
    }

    @Option({
        flags: '--tag <name>',
        description: 'Git tag to deploy (git services only)',
    })
    parseTag(value: string): string {
        return value
    }
}

@SubCommand({
    name: 'rollback',
    description: 'Restore an earlier successful deployment',
})
@Injectable()
export class DeploymentsRollbackCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<ReleaseStarted>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = rollbackInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const [releaseId, targetId] = parsed.data.args
            if (releaseId === undefined) {
                return yield* new CommandUsageError([
                    {
                        path: ['args'],
                        message: 'a release id is required',
                    },
                ])
            }
            const service = yield* DeploymentsCommandService
            return yield* service.rollback({
                releaseId,
                ...(targetId === undefined ? {} : { targetId }),
                ...(parsed.data.options.reason === undefined
                    ? {}
                    : { reason: parsed.data.options.reason }),
            })
        }).pipe(Effect.withSpan('cli.deployments.rollback.command'))
    }

    @Option({
        flags: '--reason <text>',
        description: 'Record why the rollback was started',
    })
    parseReason(value: string): string {
        return value
    }
}

@Command({
    name: 'deployments',
    description: 'List, inspect, start and roll back deployments',
    subCommands: [
        DeploymentsListCommand,
        DeploymentsLogsCommand,
        DeploymentsCreateCommand,
        DeploymentsRollbackCommand,
    ],
})
@Injectable()
export class DeploymentsCommand extends CliCommand {
    execute(): Effect.Effect<CommandResult<never>, CommandUsageError> {
        return Effect.fail(
            new CommandUsageError([
                {
                    path: ['command'],
                    message:
                        'choose `deployments list`, `deployments logs`, `deployments create` or `deployments rollback`',
                },
            ])
        )
    }
}
