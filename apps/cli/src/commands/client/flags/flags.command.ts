import { Injectable } from '@nestjs/common'
import { Effect } from 'effect'
import z from 'zod/v4'

import type {
    FeatureFlagDelegation,
    FeatureFlagDelegationCreate,
    FeatureFlagDelegationList,
    FeatureFlagSchedule,
    FeatureFlagScheduleList,
    FeatureFlagSchedulePatch,
} from '@deployer/bff-contracts/modules/flags'

import {
    Command,
    Option,
    SubCommand,
} from '../../../runtime/command/effect-command'
import { CommandUsageError } from '../../../runtime/output-errors/errors'
import { CliCommand, globalOptions } from '../../cli-command'

import { FlagsCommandService } from './flags.service'

import type { BffClient } from '../../../client/bff-client'
import type { CredentialStore } from '../../../client/credential-store'
import type { CommandError } from '../../../runtime/command/effect-command'
import type { CommandResult } from '../../../runtime/output-errors/cli-output'

type Requirements = FlagsCommandService | BffClient | CredentialStore

const noArgs = z.object({
    args: z.array(z.string()).max(0),
    options: globalOptions,
})

const oneId = z.object({
    args: z.array(z.string()).length(1),
    options: globalOptions,
})

const listInput = z.object({
    args: z.array(z.string()).max(1),
    options: globalOptions.extend({
        due: z.boolean().optional(),
    }),
})

const scheduleInput = z.object({
    args: z.array(z.string()).length(1),
    options: globalOptions.extend({
        rowVersion: z.coerce.number().int().positive(),
        scheduledFor: z.string().trim().min(1).max(64),
        patch: z.string().trim().min(1),
        note: z.string().trim().max(500).optional(),
    }),
})

const noteInput = z.object({
    args: z.array(z.string()).length(1),
    options: globalOptions.extend({
        note: z.string().trim().max(500).optional(),
    }),
})

const rejectInput = z.object({
    args: z.array(z.string()).length(1),
    options: globalOptions.extend({
        reason: z.string().trim().min(1).max(500),
    }),
})

const createDelegationInput = z.object({
    args: z.array(z.string()).max(0),
    options: globalOptions.extend({
        delegator: z.string().trim().min(1).max(200),
        delegate: z.string().trim().min(1).max(200),
        scope: z.enum(['organization', 'flag']).default('organization'),
        flag: z.string().trim().min(1).optional(),
        expires: z.string().trim().min(1).max(64),
        note: z.string().trim().max(500).optional(),
    }),
})

function parsePatchOption(
    text: string
):
    | { readonly ok: true; readonly patch: FeatureFlagSchedulePatch }
    | { readonly ok: false } {
    try {
        const parsed: unknown = JSON.parse(text)
        if (
            parsed === null ||
            typeof parsed !== 'object' ||
            Array.isArray(parsed)
        ) {
            return { ok: false }
        }
        return { ok: true, patch: parsed }
    } catch {
        return { ok: false }
    }
}

@SubCommand({
    name: 'list',
    description:
        'List scheduled flag changes for a flag, or due schedules with --due',
})
@Injectable()
export class FlagsListCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<FeatureFlagScheduleList>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = listInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const service = yield* FlagsCommandService
            if (parsed.data.options.due === true) {
                return yield* service.listDue()
            }
            const [flagId] = parsed.data.args
            if (flagId === undefined) {
                return yield* new CommandUsageError([
                    {
                        path: ['args'],
                        message: 'a flag id is required unless --due is passed',
                    },
                ])
            }
            return yield* service.listSchedules(flagId)
        }).pipe(Effect.withSpan('cli.flags.list.command'))
    }

    @Option({
        flags: '--due',
        description: 'List due schedules the caller can act on',
    })
    parseDue(): boolean {
        return true
    }
}

@SubCommand({
    name: 'schedule',
    description: 'Schedule a delayed feature flag change for approval',
})
@Injectable()
export class FlagsScheduleCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<FeatureFlagSchedule>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = scheduleInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const [flagId] = parsed.data.args
            if (flagId === undefined) {
                return yield* new CommandUsageError([
                    { path: ['args'], message: 'a flag id is required' },
                ])
            }
            const patch = parsePatchOption(parsed.data.options.patch)
            if (!patch.ok) {
                return yield* new CommandUsageError([
                    {
                        path: ['options', 'patch'],
                        message: 'the patch must be a JSON object',
                    },
                ])
            }
            const service = yield* FlagsCommandService
            return yield* service.schedule(flagId, {
                rowVersion: parsed.data.options.rowVersion,
                scheduledFor: parsed.data.options.scheduledFor,
                patch: patch.patch,
                ...(parsed.data.options.note === undefined
                    ? {}
                    : { note: parsed.data.options.note }),
            })
        }).pipe(Effect.withSpan('cli.flags.schedule.command'))
    }

    @Option({ flags: '--row-version <n>', description: 'Flag row version' })
    parseRowVersion(value: string): string {
        return value
    }

    @Option({
        flags: '--scheduled-for <iso>',
        description: 'Future ISO timestamp',
    })
    parseScheduledFor(value: string): string {
        return value
    }

    @Option({
        flags: '--patch <json>',
        description: 'JSON patch object (no key or scope)',
    })
    parsePatch(value: string): string {
        return value
    }

    @Option({ flags: '--note <text>', description: 'Optional audit note' })
    parseNote(value: string): string {
        return value
    }
}

@SubCommand({
    name: 'approve',
    description: 'Approve a pending scheduled flag change',
})
@Injectable()
export class FlagsApproveCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<FeatureFlagSchedule>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = noteInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const [scheduleId] = parsed.data.args
            if (scheduleId === undefined) {
                return yield* new CommandUsageError([
                    {
                        path: ['args'],
                        message: 'a schedule id is required',
                    },
                ])
            }
            const service = yield* FlagsCommandService
            return yield* service.approve(scheduleId, parsed.data.options.note)
        }).pipe(Effect.withSpan('cli.flags.approve.command'))
    }

    @Option({ flags: '--note <text>', description: 'Optional approval note' })
    parseNote(value: string): string {
        return value
    }
}

@SubCommand({
    name: 'reject',
    description: 'Reject a pending scheduled flag change with a reason',
})
@Injectable()
export class FlagsRejectCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<FeatureFlagSchedule>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = rejectInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const [scheduleId] = parsed.data.args
            if (scheduleId === undefined) {
                return yield* new CommandUsageError([
                    {
                        path: ['args'],
                        message: 'a schedule id is required',
                    },
                ])
            }
            const service = yield* FlagsCommandService
            return yield* service.reject(scheduleId, parsed.data.options.reason)
        }).pipe(Effect.withSpan('cli.flags.reject.command'))
    }

    @Option({
        flags: '--reason <text>',
        description: 'Why the scheduled change is rejected',
    })
    parseReason(value: string): string {
        return value
    }
}

@SubCommand({
    name: 'cancel',
    description: 'Cancel a pending or approved scheduled flag change',
})
@Injectable()
export class FlagsCancelCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<FeatureFlagSchedule>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = noteInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const [scheduleId] = parsed.data.args
            if (scheduleId === undefined) {
                return yield* new CommandUsageError([
                    {
                        path: ['args'],
                        message: 'a schedule id is required',
                    },
                ])
            }
            const service = yield* FlagsCommandService
            return yield* service.cancel(scheduleId, parsed.data.options.note)
        }).pipe(Effect.withSpan('cli.flags.cancel.command'))
    }

    @Option({
        flags: '--note <text>',
        description: 'Optional cancellation note',
    })
    parseNote(value: string): string {
        return value
    }
}

@SubCommand({
    name: 'list',
    description: 'List approval delegations for the active organization',
})
@Injectable()
export class FlagsDelegationsListCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<FeatureFlagDelegationList>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = noArgs.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const service = yield* FlagsCommandService
            return yield* service.listDelegations()
        }).pipe(Effect.withSpan('cli.flags.delegations.list.command'))
    }
}

@SubCommand({
    name: 'create',
    description: 'Delegate approval authority to an organization member',
})
@Injectable()
export class FlagsDelegationsCreateCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<FeatureFlagDelegation>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = createDelegationInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const service = yield* FlagsCommandService
            const input: FeatureFlagDelegationCreate = {
                delegatorId: parsed.data.options.delegator,
                delegateId: parsed.data.options.delegate,
                scopeKind: parsed.data.options.scope,
                flagId:
                    parsed.data.options.scope === 'flag'
                        ? (parsed.data.options.flag ?? null)
                        : null,
                expiresAt: parsed.data.options.expires,
                ...(parsed.data.options.note === undefined
                    ? {}
                    : { note: parsed.data.options.note }),
            }
            return yield* service.createDelegation(input)
        }).pipe(Effect.withSpan('cli.flags.delegations.create.command'))
    }

    @Option({
        flags: '--delegator <id>',
        description: 'Platform administrator lending approval authority',
    })
    parseDelegator(value: string): string {
        return value
    }

    @Option({
        flags: '--delegate <id>',
        description: 'Organization member receiving approval authority',
    })
    parseDelegate(value: string): string {
        return value
    }

    @Option({
        flags: '--scope <scope>',
        description: 'organization or flag',
    })
    parseScope(value: string): string {
        return value
    }

    @Option({
        flags: '--flag <id>',
        description: 'Flag id for a flag-scoped delegation',
    })
    parseFlag(value: string): string {
        return value
    }

    @Option({
        flags: '--expires <iso>',
        description: 'Future ISO expiry timestamp',
    })
    parseExpires(value: string): string {
        return value
    }

    @Option({ flags: '--note <text>', description: 'Optional delegation note' })
    parseNote(value: string): string {
        return value
    }
}

@SubCommand({
    name: 'revoke',
    description: 'Revoke an approval delegation',
})
@Injectable()
export class FlagsDelegationsRevokeCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<FeatureFlagDelegation>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = oneId.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const [delegationId] = parsed.data.args
            if (delegationId === undefined) {
                return yield* new CommandUsageError([
                    {
                        path: ['args'],
                        message: 'a delegation id is required',
                    },
                ])
            }
            const service = yield* FlagsCommandService
            return yield* service.revokeDelegation(delegationId)
        }).pipe(Effect.withSpan('cli.flags.delegations.revoke.command'))
    }
}

@SubCommand({
    name: 'delegations',
    description: 'List, create and revoke approval delegations',
    subCommands: [
        FlagsDelegationsListCommand,
        FlagsDelegationsCreateCommand,
        FlagsDelegationsRevokeCommand,
    ],
})
@Injectable()
export class FlagsDelegationsCommand extends CliCommand {
    execute(): Effect.Effect<CommandResult<never>, CommandUsageError> {
        return Effect.fail(
            new CommandUsageError([
                {
                    path: ['command'],
                    message:
                        'choose `flags delegations list`, `create` or `revoke`',
                },
            ])
        )
    }
}

@Command({
    name: 'flags',
    description:
        'Schedule, approve, reject, cancel and delegate feature flag changes',
    subCommands: [
        FlagsListCommand,
        FlagsScheduleCommand,
        FlagsApproveCommand,
        FlagsRejectCommand,
        FlagsCancelCommand,
        FlagsDelegationsCommand,
    ],
})
@Injectable()
export class FlagsCommand extends CliCommand {
    execute(): Effect.Effect<CommandResult<never>, CommandUsageError> {
        return Effect.fail(
            new CommandUsageError([
                {
                    path: ['command'],
                    message:
                        'choose `flags list`, `schedule`, `approve`, `reject`, `cancel` or `delegations`',
                },
            ])
        )
    }
}
