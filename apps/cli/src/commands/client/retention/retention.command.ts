import { Injectable } from '@nestjs/common'
import { Effect } from 'effect'
import z from 'zod/v4'

import {
    Command,
    Option,
    SubCommand,
} from '../../../runtime/command/effect-command'
import { CommandUsageError } from '../../../runtime/output-errors/errors'
import { CliCommand, globalOptions } from '../../cli-command'

import { RetentionCommandService } from './retention.service'

import type { BffClient } from '../../../client/bff-client'
import type { CredentialStore } from '../../../client/credential-store'
import type { CommandError } from '../../../runtime/command/effect-command'
import type { CommandResult } from '../../../runtime/output-errors/cli-output'

type Requirements = RetentionCommandService | BffClient | CredentialStore

const noArgs = z.object({
    args: z.array(z.string()).max(0),
    options: globalOptions,
})

const selectionSchema = z.object({
    args: z.array(z.string()).max(0),
    options: globalOptions.extend({
        policyId: z.uuid().optional(),
        projectId: z.uuid().optional(),
        serviceId: z.uuid().optional(),
        batchSize: z.coerce.number().int().min(1).max(5000).optional(),
        maxBatches: z.coerce.number().int().min(1).max(100).optional(),
    }),
})

const runsSchema = z.object({
    args: z.array(z.string()).max(0),
    options: globalOptions.extend({
        policyId: z.uuid().optional(),
        limit: z.coerce.number().int().min(1).max(200).default(50),
    }),
})

const policySchema = z.object({
    args: z.array(z.string()).max(0),
    options: globalOptions.extend({
        name: z.string().trim().max(200).optional(),
        projectId: z.uuid().optional(),
        serviceId: z.uuid().optional(),
        days: z.coerce.number().int().min(1).max(3650).optional(),
        maxBytes: z.coerce.number().int().positive().optional(),
        maxEntries: z.coerce.number().int().positive().optional(),
        disabled: z.boolean().default(false),
        archiveBeforeDelete: z.boolean().default(false),
    }),
})

@SubCommand({
    name: 'status',
    description: 'Show runtime-log archive sink availability and the last run',
})
@Injectable()
export class RetentionStatusCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<CommandResult, CommandError, Requirements> {
        return Effect.gen(function* () {
            const parsed = noArgs.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const service = yield* RetentionCommandService
            return yield* service.status()
        }).pipe(Effect.withSpan('cli.retention.status.command'))
    }
}

@SubCommand({
    name: 'policies',
    description:
        'List runtime-log retention policies in the active organization',
})
@Injectable()
export class RetentionPoliciesCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<CommandResult, CommandError, Requirements> {
        return Effect.gen(function* () {
            const parsed = noArgs.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const service = yield* RetentionCommandService
            return yield* service.policies()
        }).pipe(Effect.withSpan('cli.retention.policies.command'))
    }
}

@SubCommand({
    name: 'runs',
    description: 'List the runtime-log retention run ledger',
})
@Injectable()
export class RetentionRunsCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<CommandResult, CommandError, Requirements> {
        return Effect.gen(function* () {
            const parsed = runsSchema.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const service = yield* RetentionCommandService
            return yield* service.runs(
                parsed.data.options.policyId,
                parsed.data.options.limit
            )
        }).pipe(Effect.withSpan('cli.retention.runs.command'))
    }

    @Option({ flags: '--policy-id <uuid>', description: 'Filter by policy id' })
    parsePolicyId(value: string): string {
        return value
    }

    @Option({ flags: '--limit <n>', description: 'Maximum runs (default 50)' })
    parseLimit(value: string): number {
        return Number(value)
    }
}

@SubCommand({
    name: 'policy-upsert',
    description: 'Create or replace a runtime-log retention policy by scope',
})
@Injectable()
export class RetentionPolicyUpsertCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<CommandResult, CommandError, Requirements> {
        return Effect.gen(function* () {
            const parsed = policySchema.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const { options: input } = parsed.data
            if (
                input.days === undefined &&
                input.maxBytes === undefined &&
                input.maxEntries === undefined
            ) {
                return yield* new CommandUsageError([
                    {
                        path: ['options'],
                        message:
                            'at least one of --days, --max-bytes or --max-entries is required',
                    },
                ])
            }
            const service = yield* RetentionCommandService
            return yield* service.upsertPolicy({
                ...(input.name === undefined ? {} : { name: input.name }),
                ...(input.projectId === undefined
                    ? {}
                    : { projectId: input.projectId }),
                ...(input.serviceId === undefined
                    ? {}
                    : { serviceId: input.serviceId }),
                enabled: !input.disabled,
                ...(input.days === undefined
                    ? { retentionDays: null }
                    : { retentionDays: input.days }),
                ...(input.maxBytes === undefined
                    ? { maxBytes: null }
                    : { maxBytes: input.maxBytes }),
                ...(input.maxEntries === undefined
                    ? { maxEntries: null }
                    : { maxEntries: input.maxEntries }),
                archiveBeforeDelete: input.archiveBeforeDelete,
            })
        }).pipe(Effect.withSpan('cli.retention.policy-upsert.command'))
    }

    @Option({ flags: '--name <name>', description: 'Policy label' })
    parseName(value: string): string {
        return value
    }

    @Option({ flags: '--project-id <uuid>', description: 'Project scope id' })
    parseProjectId(value: string): string {
        return value
    }

    @Option({
        flags: '--service-id <uuid>',
        description: 'Service/app scope id',
    })
    parseServiceId(value: string): string {
        return value
    }

    @Option({ flags: '--days <n>', description: 'Retention window in days' })
    parseDays(value: string): number {
        return Number(value)
    }

    @Option({ flags: '--max-bytes <n>', description: 'Maximum stored bytes' })
    parseMaxBytes(value: string): number {
        return Number(value)
    }

    @Option({
        flags: '--max-entries <n>',
        description: 'Maximum stored entries',
    })
    parseMaxEntries(value: string): number {
        return Number(value)
    }

    @Option({
        flags: '--archive-before-delete',
        description: 'Require the archive sink before deleting',
    })
    parseArchiveBeforeDelete(): boolean {
        return true
    }

    @Option({
        flags: '--disabled',
        description: 'Park deletion for this scope',
    })
    parseDisabled(): boolean {
        return true
    }
}

export function retentionSelectionFromOptions(options: {
    readonly policyId?: string | undefined
    readonly projectId?: string | undefined
    readonly serviceId?: string | undefined
    readonly batchSize?: number | undefined
    readonly maxBatches?: number | undefined
}): {
    readonly policyId?: string
    readonly projectId?: string
    readonly serviceId?: string
    readonly batchSize?: number
    readonly maxBatches?: number
} {
    return {
        ...(options.policyId === undefined
            ? {}
            : { policyId: options.policyId }),
        ...(options.projectId === undefined
            ? {}
            : { projectId: options.projectId }),
        ...(options.serviceId === undefined
            ? {}
            : { serviceId: options.serviceId }),
        ...(options.batchSize === undefined
            ? {}
            : { batchSize: options.batchSize }),
        ...(options.maxBatches === undefined
            ? {}
            : { maxBatches: options.maxBatches }),
    }
}

@SubCommand({
    name: 'enforce',
    description: 'Run runtime-log retention enforcement now (destructive)',
})
@Injectable()
export class RetentionEnforceCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<CommandResult, CommandError, Requirements> {
        return Effect.gen(function* () {
            const parsed = selectionSchema.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            if (!parsed.data.options.yes) {
                return yield* new CommandUsageError([
                    {
                        path: ['options', 'yes'],
                        message:
                            'enforcement deletes runtime logs; pass --yes to confirm',
                    },
                ])
            }
            const service = yield* RetentionCommandService
            return yield* service.enforce(
                retentionSelectionFromOptions(parsed.data.options)
            )
        }).pipe(Effect.withSpan('cli.retention.enforce.command'))
    }

    @Option({ flags: '--policy-id <uuid>', description: 'Policy id to run' })
    parsePolicyId(value: string): string {
        return value
    }

    @Option({ flags: '--project-id <uuid>', description: 'Project scope id' })
    parseProjectId(value: string): string {
        return value
    }

    @Option({ flags: '--service-id <uuid>', description: 'Service scope id' })
    parseServiceId(value: string): string {
        return value
    }

    @Option({ flags: '--batch-size <n>', description: 'Rows per batch' })
    parseBatchSize(value: string): number {
        return Number(value)
    }

    @Option({ flags: '--max-batches <n>', description: 'Batches per run' })
    parseMaxBatches(value: string): number {
        return Number(value)
    }
}

@SubCommand({
    name: 'dry-run',
    description: 'Estimate eligible runtime-log rows without deleting',
})
@Injectable()
export class RetentionDryRunCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<CommandResult, CommandError, Requirements> {
        return Effect.gen(function* () {
            const parsed = selectionSchema.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const service = yield* RetentionCommandService
            return yield* service.dryRun(
                retentionSelectionFromOptions(parsed.data.options)
            )
        }).pipe(Effect.withSpan('cli.retention.dry-run.command'))
    }

    @Option({
        flags: '--policy-id <uuid>',
        description: 'Policy id to estimate',
    })
    parsePolicyId(value: string): string {
        return value
    }

    @Option({ flags: '--project-id <uuid>', description: 'Project scope id' })
    parseProjectId(value: string): string {
        return value
    }

    @Option({ flags: '--service-id <uuid>', description: 'Service scope id' })
    parseServiceId(value: string): string {
        return value
    }
}

@Command({
    name: 'retention',
    description:
        'Runtime-log retention: status, policies, runs, dry-run and enforcement',
    subCommands: [
        RetentionStatusCommand,
        RetentionPoliciesCommand,
        RetentionRunsCommand,
        RetentionPolicyUpsertCommand,
        RetentionEnforceCommand,
        RetentionDryRunCommand,
    ],
})
@Injectable()
export class RetentionCommand extends CliCommand {
    execute(): Effect.Effect<CommandResult<never>, CommandUsageError> {
        return Effect.fail(
            new CommandUsageError([
                {
                    path: ['command'],
                    message:
                        'choose `retention status`, `policies`, `runs`, `policy-upsert`, `enforce` or `dry-run`',
                },
            ])
        )
    }
}
