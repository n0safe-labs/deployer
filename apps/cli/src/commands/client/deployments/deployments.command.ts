import { Injectable } from '@nestjs/common'
import { Effect } from 'effect'
import z from 'zod/v4'

import type {
    ReleaseApprovals,
    ReleaseCancelResult,
    ReleaseDecisionResult,
    ReleaseList,
    ReleaseLogs,
    ReleasePreviewList,
    ReleasePreviewResult,
    ReleaseSet,
    ReleaseSetList,
    ReleaseSetRollbackResult,
    ReleaseStarted,
    ReleaseTriggerResult,
} from '@deployer/bff-contracts'

import {
    Command,
    Option,
    SubCommand,
} from '../../../runtime/command/effect-command'
import {
    CliOutput,
    type CommandResult,
} from '../../../runtime/output-errors/cli-output'
import { CommandUsageError } from '../../../runtime/output-errors/errors'
import { CliCommand, globalOptions } from '../../cli-command'

import { DeploymentsCommandService } from './deployments.service'

import type { BffClient } from '../../../client/bff-client'
import type { CredentialStore } from '../../../client/credential-store'
import type { CommandError } from '../../../runtime/command/effect-command'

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

const cancelInput = z.object({
    args: z.array(z.string()).length(1),
    options: globalOptions.extend({
        reason: z.string().trim().min(1).max(500).optional(),
    }),
})

const retryInput = z.object({
    args: z.array(z.string()).length(1),
    options: globalOptions,
})

const promoteInput = z.object({
    args: z.array(z.string()).length(2),
    options: globalOptions.extend({
        note: z.string().trim().min(1).max(500).optional(),
    }),
})

const decisionInput = z.object({
    args: z.array(z.string()).length(1),
    options: globalOptions.extend({
        comment: z.string().trim().min(1).max(2000).optional(),
        reason: z.string().trim().min(1).max(2000).optional(),
    }),
})

const noArgs = z.object({
    args: z.array(z.string()).max(0),
    options: globalOptions,
})

const setListInput = z.object({
    args: z.array(z.string()).max(0),
    options: globalOptions.extend({
        environment: z.string().trim().min(1).max(128).optional(),
        service: z.string().trim().min(1).optional(),
        limit: z.coerce.number().int().min(1).max(100).default(20),
        offset: z.coerce.number().int().min(0).default(0),
    }),
})

const setIdInput = z.object({
    args: z.array(z.string()).length(1),
    options: globalOptions.extend({
        reason: z.string().trim().min(1).max(500).optional(),
    }),
})

const setCreateInput = z.object({
    args: z.array(z.string()).max(0),
    options: globalOptions.extend({
        service: z.string().trim().min(1).optional(),
        group: z.string().trim().min(1).optional(),
        environment: z.string().trim().min(1).max(128),
        environmentId: z.string().trim().min(1).optional(),
        idempotencyKey: z.string().trim().min(8).max(200).optional(),
    }),
})

const previewListInput = z.object({
    args: z.array(z.string()).max(0),
    options: globalOptions.extend({
        project: z.string().trim().min(1).optional(),
    }),
})

const previewIdInput = z.object({
    args: z.array(z.string()).length(1),
    options: globalOptions.extend({
        hours: z.coerce
            .number()
            .int()
            .min(1)
            .max(24 * 90)
            .default(24),
        reason: z.string().trim().min(1).max(200).optional(),
    }),
})

@SubCommand({
    name: 'cancel',
    description: 'Cancel a release that has not settled',
})
@Injectable()
export class DeploymentsCancelCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<ReleaseCancelResult>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = cancelInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const [releaseId] = parsed.data.args
            if (releaseId === undefined) {
                return yield* new CommandUsageError([
                    { path: ['args'], message: 'a release id is required' },
                ])
            }
            const service = yield* DeploymentsCommandService
            return yield* service.cancel({
                releaseId,
                ...(parsed.data.options.reason === undefined
                    ? {}
                    : { reason: parsed.data.options.reason }),
            })
        }).pipe(Effect.withSpan('cli.deployments.cancel.command'))
    }

    @Option({
        flags: '--reason <text>',
        description: 'Record why the release was cancelled',
    })
    parseReason(value: string): string {
        return value
    }
}

@SubCommand({
    name: 'retry',
    description: 'Retry a failed or cancelled release',
})
@Injectable()
export class DeploymentsRetryCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<ReleaseStarted>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = retryInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const [releaseId] = parsed.data.args
            if (releaseId === undefined) {
                return yield* new CommandUsageError([
                    { path: ['args'], message: 'a release id is required' },
                ])
            }
            const service = yield* DeploymentsCommandService
            return yield* service.retry({ releaseId })
        }).pipe(Effect.withSpan('cli.deployments.retry.command'))
    }
}

@SubCommand({
    name: 'promote',
    description: 'Promote a release’s image to another environment',
})
@Injectable()
export class DeploymentsPromoteCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<ReleaseStarted>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = promoteInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const [releaseId, environment] = parsed.data.args
            if (releaseId === undefined || environment === undefined) {
                return yield* new CommandUsageError([
                    {
                        path: ['args'],
                        message:
                            'a release id and a target environment are required',
                    },
                ])
            }
            const service = yield* DeploymentsCommandService
            return yield* service.promote({
                releaseId,
                environment,
                ...(parsed.data.options.note === undefined
                    ? {}
                    : { note: parsed.data.options.note }),
            })
        }).pipe(Effect.withSpan('cli.deployments.promote.command'))
    }

    @Option({
        flags: '--note <text>',
        description: 'Record a note with the promotion',
    })
    parseNote(value: string): string {
        return value
    }
}

@SubCommand({
    name: 'approve',
    description: 'Approve a release parked for approval',
})
@Injectable()
export class DeploymentsApproveCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<ReleaseDecisionResult>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = decisionInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const [releaseId] = parsed.data.args
            if (releaseId === undefined) {
                return yield* new CommandUsageError([
                    { path: ['args'], message: 'a release id is required' },
                ])
            }
            const service = yield* DeploymentsCommandService
            return yield* service.approve({
                releaseId,
                ...(parsed.data.options.comment === undefined
                    ? {}
                    : { comment: parsed.data.options.comment }),
            })
        }).pipe(Effect.withSpan('cli.deployments.approve.command'))
    }

    @Option({
        flags: '--comment <text>',
        description: 'Record a comment with the approval',
    })
    parseComment(value: string): string {
        return value
    }
}

@SubCommand({
    name: 'reject',
    description: 'Reject a release parked for approval',
})
@Injectable()
export class DeploymentsRejectCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<ReleaseDecisionResult>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = decisionInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const [releaseId] = parsed.data.args
            if (releaseId === undefined) {
                return yield* new CommandUsageError([
                    { path: ['args'], message: 'a release id is required' },
                ])
            }
            const service = yield* DeploymentsCommandService
            return yield* service.reject({
                releaseId,
                ...(parsed.data.options.reason === undefined
                    ? {}
                    : { reason: parsed.data.options.reason }),
            })
        }).pipe(Effect.withSpan('cli.deployments.reject.command'))
    }

    @Option({
        flags: '--reason <text>',
        description: 'Why the release is rejected (required)',
    })
    parseReason(value: string): string {
        return value
    }
}

@SubCommand({
    name: 'approvals',
    description: 'List releases waiting for an approval decision',
})
@Injectable()
export class DeploymentsApprovalsCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<ReleaseApprovals>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = noArgs.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const service = yield* DeploymentsCommandService
            return yield* service.approvals()
        }).pipe(Effect.withSpan('cli.deployments.approvals.command'))
    }
}

@SubCommand({
    name: 'list',
    description: 'List release sets, newest first',
})
@Injectable()
export class DeploymentsSetsListCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<ReleaseSetList>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = setListInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const service = yield* DeploymentsCommandService
            return yield* service.listSets({
                limit: parsed.data.options.limit,
                offset: parsed.data.options.offset,
                ...(parsed.data.options.environment === undefined
                    ? {}
                    : { environment: parsed.data.options.environment }),
                ...(parsed.data.options.service === undefined
                    ? {}
                    : { serviceId: parsed.data.options.service }),
            })
        }).pipe(Effect.withSpan('cli.deployments.sets.list.command'))
    }

    @Option({
        flags: '--environment <name>',
        description: 'Only sets for this environment',
    })
    parseEnvironment(value: string): string {
        return value
    }

    @Option({
        flags: '--service <id>',
        description: 'Only sets that include this service',
    })
    parseService(value: string): string {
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
    name: 'show',
    description: 'Show one release set with its waves and progress',
})
@Injectable()
export class DeploymentsSetsShowCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<CommandResult<ReleaseSet>, CommandError, Requirements> {
        return Effect.gen(function* () {
            const parsed = setIdInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const [releaseSetId] = parsed.data.args
            if (releaseSetId === undefined) {
                return yield* new CommandUsageError([
                    {
                        path: ['args'],
                        message: 'a release set id is required',
                    },
                ])
            }
            const service = yield* DeploymentsCommandService
            return yield* service.getSet(releaseSetId)
        }).pipe(Effect.withSpan('cli.deployments.sets.show.command'))
    }
}

@SubCommand({
    name: 'create',
    description: 'Release several services together as one set',
})
@Injectable()
export class DeploymentsSetsCreateCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<CommandResult<ReleaseSet>, CommandError, Requirements> {
        return Effect.gen(function* () {
            const parsed = setCreateInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const serviceIds = parsed.data.options.service
                ?.split(',')
                .map((id) => id.trim())
                .filter((id) => id.length > 0)
            if (
                (serviceIds === undefined || serviceIds.length === 0) ===
                (parsed.data.options.group === undefined)
            ) {
                return yield* new CommandUsageError([
                    {
                        path: ['options'],
                        message: 'name either --service or --group, not both',
                    },
                ])
            }
            const service = yield* DeploymentsCommandService
            return yield* service.createSet({
                ...(serviceIds === undefined ? {} : { serviceIds }),
                ...(parsed.data.options.group === undefined
                    ? {}
                    : { groupId: parsed.data.options.group }),
                environment: parsed.data.options.environment,
                ...(parsed.data.options.environmentId === undefined
                    ? {}
                    : { environmentId: parsed.data.options.environmentId }),
                ...(parsed.data.options.idempotencyKey === undefined
                    ? {}
                    : {
                          idempotencyKey: parsed.data.options.idempotencyKey,
                      }),
            })
        }).pipe(Effect.withSpan('cli.deployments.sets.create.command'))
    }

    @Option({
        flags: '--service <ids>',
        description: 'Comma-separated service ids to release together',
    })
    parseService(value: string): string {
        return value
    }

    @Option({
        flags: '--group <id>',
        description: 'Release every service in this group',
    })
    parseGroup(value: string): string {
        return value
    }

    @Option({
        flags: '--environment <name>',
        description: 'Target environment (name, slug or id)',
    })
    parseEnvironment(value: string): string {
        return value
    }

    @Option({
        flags: '--environment-id <id>',
        description: 'Target environment id (skips name resolution)',
    })
    parseEnvironmentId(value: string): string {
        return value
    }

    @Option({
        flags: '--idempotency-key <key>',
        description: 'Reuse key to make a repeated create a no-op',
    })
    parseIdempotencyKey(value: string): string {
        return value
    }
}

@SubCommand({
    name: 'rollback',
    description:
        'Restore every service in a release set to its previous release',
})
@Injectable()
export class DeploymentsSetsRollbackCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<ReleaseSetRollbackResult>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = setIdInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const [releaseSetId] = parsed.data.args
            if (releaseSetId === undefined) {
                return yield* new CommandUsageError([
                    {
                        path: ['args'],
                        message: 'a release set id is required',
                    },
                ])
            }
            const service = yield* DeploymentsCommandService
            return yield* service.rollbackSet({
                releaseSetId,
                ...(parsed.data.options.reason === undefined
                    ? {}
                    : { reason: parsed.data.options.reason }),
            })
        }).pipe(Effect.withSpan('cli.deployments.sets.rollback.command'))
    }

    @Option({
        flags: '--reason <text>',
        description: 'Record why the set was rolled back',
    })
    parseReason(value: string): string {
        return value
    }
}

@Command({
    name: 'sets',
    description: 'List, show, create and roll back release sets',
    subCommands: [
        DeploymentsSetsListCommand,
        DeploymentsSetsShowCommand,
        DeploymentsSetsCreateCommand,
        DeploymentsSetsRollbackCommand,
    ],
})
@Injectable()
export class DeploymentsSetsCommand extends CliCommand {
    execute(): Effect.Effect<CommandResult<never>, CommandUsageError> {
        return Effect.fail(
            new CommandUsageError([
                {
                    path: ['command'],
                    message:
                        'choose `deployments sets list`, `show`, `create` or `rollback`',
                },
            ])
        )
    }
}

@SubCommand({
    name: 'list',
    description: 'List preview environments',
})
@Injectable()
export class DeploymentsPreviewsListCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<ReleasePreviewList>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = previewListInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const service = yield* DeploymentsCommandService
            return yield* service.listPreviews({
                ...(parsed.data.options.project === undefined
                    ? {}
                    : { projectId: parsed.data.options.project }),
            })
        }).pipe(Effect.withSpan('cli.deployments.previews.list.command'))
    }

    @Option({
        flags: '--project <id>',
        description: 'Only previews of this project',
    })
    parseProject(value: string): string {
        return value
    }
}

@SubCommand({
    name: 'extend',
    description: 'Extend a preview’s lifetime',
})
@Injectable()
export class DeploymentsPreviewsExtendCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<ReleasePreviewResult>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = previewIdInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const [previewId] = parsed.data.args
            if (previewId === undefined) {
                return yield* new CommandUsageError([
                    { path: ['args'], message: 'a preview id is required' },
                ])
            }
            const service = yield* DeploymentsCommandService
            return yield* service.extendPreview({
                previewId,
                hours: parsed.data.options.hours,
            })
        }).pipe(Effect.withSpan('cli.deployments.previews.extend.command'))
    }

    @Option({
        flags: '--hours <count>',
        description: 'Hours to add (1-2160, default 24)',
    })
    parseHours(value: string): string {
        return value
    }
}

@SubCommand({
    name: 'destroy',
    description: 'Destroy a preview environment',
})
@Injectable()
export class DeploymentsPreviewsDestroyCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<ReleasePreviewResult>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = previewIdInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const [previewId] = parsed.data.args
            if (previewId === undefined) {
                return yield* new CommandUsageError([
                    { path: ['args'], message: 'a preview id is required' },
                ])
            }
            const service = yield* DeploymentsCommandService
            return yield* service.destroyPreview({
                previewId,
                ...(parsed.data.options.reason === undefined
                    ? {}
                    : { reason: parsed.data.options.reason }),
            })
        }).pipe(Effect.withSpan('cli.deployments.previews.destroy.command'))
    }

    @Option({
        flags: '--reason <text>',
        description: 'Record why the preview is destroyed',
    })
    parseReason(value: string): string {
        return value
    }
}

@Command({
    name: 'previews',
    description: 'List, extend and destroy preview environments',
    subCommands: [
        DeploymentsPreviewsListCommand,
        DeploymentsPreviewsExtendCommand,
        DeploymentsPreviewsDestroyCommand,
    ],
})
@Injectable()
export class DeploymentsPreviewsCommand extends CliCommand {
    execute(): Effect.Effect<CommandResult<never>, CommandUsageError> {
        return Effect.fail(
            new CommandUsageError([
                {
                    path: ['command'],
                    message:
                        'choose `deployments previews list`, `extend` or `destroy`',
                },
            ])
        )
    }
}

@Command({
    name: 'deployments',
    description:
        'List, inspect, start, cancel, retry, promote, approve and roll back deployments, release sets and previews',
    subCommands: [
        DeploymentsListCommand,
        DeploymentsLogsCommand,
        DeploymentsCreateCommand,
        DeploymentsRollbackCommand,
        DeploymentsCancelCommand,
        DeploymentsRetryCommand,
        DeploymentsPromoteCommand,
        DeploymentsApproveCommand,
        DeploymentsRejectCommand,
        DeploymentsApprovalsCommand,
        DeploymentsSetsCommand,
        DeploymentsPreviewsCommand,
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
