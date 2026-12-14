import { Injectable } from '@nestjs/common'
import { Effect } from 'effect'
import z from 'zod/v4'

import type {
    AccessApiKeys,
    AccessAuditPage,
    AccessInvitations,
    AccessOverview,
    AccessRoles,
    AccessUserDetail,
    AccessUsers,
} from '@deployer/bff-contracts'

import {
    Command,
    Option,
    SubCommand,
} from '../../../runtime/command/effect-command'
import { CommandUsageError } from '../../../runtime/output-errors/errors'
import { CliCommand, globalOptions } from '../../cli-command'

import { AccessCommandService } from './access.service'

import type { BffClient } from '../../../client/bff-client'
import type { CredentialStore } from '../../../client/credential-store'
import type { CommandResult } from '../../../runtime/output-errors/cli-output'
import type { CommandError } from '../../../runtime/command/effect-command'

type Requirements = AccessCommandService | BffClient | CredentialStore

const noArgs = z.object({
    args: z.array(z.string()).max(0),
    options: globalOptions,
})

const userInput = z.object({
    args: z.array(z.string()).length(1),
    options: globalOptions,
})

const usersInput = z.object({
    args: z.array(z.string()).max(0),
    options: globalOptions.extend({
        search: z.string().trim().min(1).max(200).optional(),
        limit: z.coerce.number().int().min(1).max(100).default(20),
        offset: z.coerce.number().int().min(0).default(0),
    }),
})

const auditInput = z.object({
    args: z.array(z.string()).max(0),
    options: globalOptions.extend({
        action: z.string().trim().min(1).max(120).optional(),
        beforeId: z.coerce.number().int().positive().optional(),
        limit: z.coerce.number().int().min(1).max(200).default(50),
    }),
})

@SubCommand({
    name: 'overview',
    description: 'Show the caller, role counts and step-up state',
})
@Injectable()
export class AccessOverviewCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<AccessOverview>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = noArgs.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const service = yield* AccessCommandService
            return yield* service.overview()
        }).pipe(Effect.withSpan('cli.access.overview.command'))
    }
}

@SubCommand({
    name: 'users',
    description: 'List accounts',
})
@Injectable()
export class AccessUsersCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<CommandResult<AccessUsers>, CommandError, Requirements> {
        return Effect.gen(function* () {
            const parsed = usersInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const service = yield* AccessCommandService
            return yield* service.users({
                limit: parsed.data.options.limit,
                offset: parsed.data.options.offset,
                ...(parsed.data.options.search === undefined
                    ? {}
                    : { search: parsed.data.options.search }),
            })
        }).pipe(Effect.withSpan('cli.access.users.command'))
    }

    @Option({
        flags: '--search <text>',
        description: 'Match a name or email',
    })
    parseSearch(value: string): string {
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
    name: 'user',
    description: 'Show one account with its role, sessions and history',
})
@Injectable()
export class AccessUserCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<AccessUserDetail>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = userInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const [userId] = parsed.data.args
            if (userId === undefined) {
                return yield* new CommandUsageError([
                    { path: ['args'], message: 'a user id is required' },
                ])
            }
            const service = yield* AccessCommandService
            return yield* service.user(userId)
        }).pipe(Effect.withSpan('cli.access.user.command'))
    }
}

@SubCommand({
    name: 'roles',
    description: 'List roles, permissions and live assignments',
})
@Injectable()
export class AccessRolesCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<CommandResult<AccessRoles>, CommandError, Requirements> {
        return Effect.gen(function* () {
            const parsed = noArgs.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const service = yield* AccessCommandService
            return yield* service.roles()
        }).pipe(Effect.withSpan('cli.access.roles.command'))
    }
}

@SubCommand({
    name: 'keys',
    description: 'List API keys (prefixes only, never the secret)',
})
@Injectable()
export class AccessKeysCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<CommandResult<AccessApiKeys>, CommandError, Requirements> {
        return Effect.gen(function* () {
            const parsed = noArgs.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const service = yield* AccessCommandService
            return yield* service.keys()
        }).pipe(Effect.withSpan('cli.access.keys.command'))
    }
}

@SubCommand({
    name: 'invitations',
    description: 'List invitations and their state',
})
@Injectable()
export class AccessInvitationsCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<AccessInvitations>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = noArgs.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const service = yield* AccessCommandService
            return yield* service.invitations()
        }).pipe(Effect.withSpan('cli.access.invitations.command'))
    }
}

@SubCommand({
    name: 'audit',
    description: 'Read the identity audit log',
})
@Injectable()
export class AccessAuditCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<AccessAuditPage>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = auditInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const service = yield* AccessCommandService
            return yield* service.audit({
                limit: parsed.data.options.limit,
                ...(parsed.data.options.action === undefined
                    ? {}
                    : { action: parsed.data.options.action }),
                ...(parsed.data.options.beforeId === undefined
                    ? {}
                    : { beforeId: parsed.data.options.beforeId }),
            })
        }).pipe(Effect.withSpan('cli.access.audit.command'))
    }

    @Option({
        flags: '--action <action>',
        description: 'Only this action',
    })
    parseAction(value: string): string {
        return value
    }

    @Option({
        flags: '--before-id <id>',
        description: 'Read the next older page before this id',
    })
    parseBeforeId(value: string): string {
        return value
    }

    @Option({
        flags: '--limit <count>',
        description: 'Page size (1-200, default 50)',
    })
    parseLimit(value: string): string {
        return value
    }
}

@Command({
    name: 'access',
    description:
        'Overview, people, roles, API keys, invitations and identity audit',
    subCommands: [
        AccessOverviewCommand,
        AccessUsersCommand,
        AccessUserCommand,
        AccessRolesCommand,
        AccessKeysCommand,
        AccessInvitationsCommand,
        AccessAuditCommand,
    ],
})
@Injectable()
export class AccessCommand extends CliCommand {
    execute(): Effect.Effect<CommandResult<never>, CommandUsageError> {
        return Effect.fail(
            new CommandUsageError([
                {
                    path: ['command'],
                    message:
                        'choose `access overview`, `users`, `user`, `roles`, `keys`, `invitations` or `audit`',
                },
            ])
        )
    }
}
