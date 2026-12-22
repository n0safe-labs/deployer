import { Injectable } from '@nestjs/common'
import { Effect } from 'effect'
import z from 'zod/v4'

import type {
    AccessApiKeys,
    AccessAuditPage,
    AccessEffectiveExplain,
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

import {
    AccessCommandService,
    type AccessKeyMinted,
    type AccessKeyScope,
} from './access.service'

import type { BffClient } from '../../../client/bff-client'
import type { CredentialStore } from '../../../client/credential-store'
import type { CommandError } from '../../../runtime/command/effect-command'
import type { CommandResult } from '../../../runtime/output-errors/cli-output'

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

const allowCidrList = z.array(z.string().trim().min(1).max(128)).optional()

const keyCreateInput = z.object({
    args: z.array(z.string()).max(0),
    options: globalOptions.extend({
        name: z.string().trim().min(1).max(80),
        role: z.string().trim().min(2).max(32),
        expiresInDays: z.coerce.number().int().min(1).max(365),
        scope: z
            .enum(['platform', 'project', 'environment'])
            .default('platform'),
        project: z.string().trim().min(1).max(128).optional(),
        environment: z.string().trim().min(1).max(128).optional(),
        allowCidr: allowCidrList,
    }),
})

const keyRotateInput = z.object({
    args: z.array(z.string()).max(0),
    options: globalOptions.extend({
        id: z.string().trim().min(1).max(128),
        expiresInDays: z.coerce.number().int().min(1).max(365).optional(),
        overlapHours: z.coerce.number().int().min(1).max(72).optional(),
        allowCidr: allowCidrList,
        clearAllowlist: z.boolean().default(false),
    }),
})

const keyRevokeInput = z.object({
    args: z.array(z.string()).max(0),
    options: globalOptions.extend({
        id: z.string().trim().min(1).max(128),
    }),
})

const explainInput = z.object({
    args: z.array(z.string()).max(0),
    options: globalOptions.extend({
        subject: z.string().trim().min(1).max(128),
        scope: z.enum([
            'platform',
            'global',
            'project',
            'group',
            'environment',
            'node',
        ]),
        scopeId: z.string().trim().min(1).max(128).optional(),
        permission: z.string().trim().min(3).optional(),
        ip: z.string().trim().min(1).max(128).optional(),
        environmentKind: z.string().trim().min(1).max(64).optional(),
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

@SubCommand({
    name: 'key-create',
    description: 'Mint an API key (the raw key is shown once)',
})
@Injectable()
export class AccessKeyCreateCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<AccessKeyMinted>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = keyCreateInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const opts = parsed.data.options
            let scope: AccessKeyScope
            if (opts.scope === 'platform') {
                scope = { type: 'platform' }
            } else if (opts.scope === 'project') {
                if (opts.project === undefined) {
                    return yield* new CommandUsageError([
                        {
                            path: ['options', 'project'],
                            message:
                                '--project is required when --scope is project',
                        },
                    ])
                }
                scope = { type: 'project', projectId: opts.project }
            } else {
                if (opts.project === undefined) {
                    return yield* new CommandUsageError([
                        {
                            path: ['options', 'project'],
                            message:
                                '--project is required when --scope is environment',
                        },
                    ])
                }
                if (opts.environment === undefined) {
                    return yield* new CommandUsageError([
                        {
                            path: ['options', 'environment'],
                            message:
                                '--environment is required when --scope is environment',
                        },
                    ])
                }
                scope = {
                    type: 'environment',
                    projectId: opts.project,
                    environmentId: opts.environment,
                }
            }
            const service = yield* AccessCommandService
            return yield* service.createKey({
                name: opts.name,
                role: opts.role,
                expiresInDays: opts.expiresInDays,
                scope,
                ...(opts.allowCidr === undefined
                    ? {}
                    : { ipAllowlist: opts.allowCidr }),
            })
        }).pipe(Effect.withSpan('cli.access.key-create.command'))
    }

    @Option({ flags: '--name <name>', description: 'Key name' })
    parseName(value: string): string {
        return value
    }

    @Option({ flags: '--role <role>', description: 'Role ceiling for the key' })
    parseRole(value: string): string {
        return value
    }

    @Option({
        flags: '--expires-in-days <days>',
        description: 'Lifetime in days (1-365)',
    })
    parseExpiresInDays(value: string): string {
        return value
    }

    @Option({
        flags: '--scope <scope>',
        description:
            'Scope: platform | project | environment (default platform)',
    })
    parseScope(value: string): string {
        return value
    }

    @Option({
        flags: '--project <id>',
        description: 'Project id for project/environment scope',
    })
    parseProject(value: string): string {
        return value
    }

    @Option({
        flags: '--environment <id>',
        description: 'Environment id for environment scope',
    })
    parseEnvironment(value: string): string {
        return value
    }

    @Option({
        flags: '--allow-cidr <cidr>',
        description: 'Allow this source CIDR (repeatable)',
    })
    parseAllowCidr(value: string, previous?: string[]): string[] {
        return [...(previous ?? []), value]
    }
}

@SubCommand({
    name: 'key-rotate',
    description: 'Rotate an API key (the new raw key is shown once)',
})
@Injectable()
export class AccessKeyRotateCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<AccessKeyMinted>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = keyRotateInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const opts = parsed.data.options
            if (opts.clearAllowlist && opts.allowCidr !== undefined) {
                return yield* new CommandUsageError([
                    {
                        path: ['options', 'allowCidr'],
                        message:
                            '--clear-allowlist cannot be combined with --allow-cidr',
                    },
                ])
            }
            const ipAllowlist = opts.clearAllowlist ? [] : opts.allowCidr
            const service = yield* AccessCommandService
            return yield* service.rotateKey({
                id: opts.id,
                ...(opts.expiresInDays === undefined
                    ? {}
                    : { expiresInDays: opts.expiresInDays }),
                ...(opts.overlapHours === undefined
                    ? {}
                    : { overlapHours: opts.overlapHours }),
                ...(ipAllowlist === undefined ? {} : { ipAllowlist }),
            })
        }).pipe(Effect.withSpan('cli.access.key-rotate.command'))
    }

    @Option({ flags: '--id <id>', description: 'API key id' })
    parseId(value: string): string {
        return value
    }

    @Option({
        flags: '--expires-in-days <days>',
        description: 'Replacement lifetime in days (1-365)',
    })
    parseExpiresInDays(value: string): string {
        return value
    }

    @Option({
        flags: '--overlap-hours <hours>',
        description: 'Old key overlap in hours (1-72)',
    })
    parseOverlapHours(value: string): string {
        return value
    }

    @Option({
        flags: '--allow-cidr <cidr>',
        description: 'Override allowlist with this CIDR (repeatable)',
    })
    parseAllowCidr(value: string, previous?: string[]): string[] {
        return [...(previous ?? []), value]
    }

    @Option({
        flags: '--clear-allowlist',
        description: 'Clear the allowlist on the replacement',
    })
    parseClearAllowlist(): boolean {
        return true
    }
}

@SubCommand({
    name: 'key-revoke',
    description: 'Revoke an API key',
})
@Injectable()
export class AccessKeyRevokeCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<{ readonly revoked: true }>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = keyRevokeInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const service = yield* AccessCommandService
            return yield* service.revokeKey({ id: parsed.data.options.id })
        }).pipe(Effect.withSpan('cli.access.key-revoke.command'))
    }

    @Option({ flags: '--id <id>', description: 'API key id' })
    parseId(value: string): string {
        return value
    }
}

@SubCommand({
    name: 'explain',
    description: 'Explain a subject’s effective access at one scope',
})
@Injectable()
export class AccessExplainCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<AccessEffectiveExplain>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = explainInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const opts = parsed.data.options
            const service = yield* AccessCommandService
            return yield* service.explain({
                subjectId: opts.subject,
                scope: opts.scope === 'platform' ? 'global' : opts.scope,
                ...(opts.scopeId === undefined
                    ? {}
                    : { scopeId: opts.scopeId }),
                ...(opts.permission === undefined
                    ? {}
                    : { permission: opts.permission }),
                ...(opts.ip === undefined ? {} : { requestIp: opts.ip }),
                ...(opts.environmentKind === undefined
                    ? {}
                    : { requestEnvironmentKind: opts.environmentKind }),
            })
        }).pipe(Effect.withSpan('cli.access.explain.command'))
    }

    @Option({ flags: '--subject <id>', description: 'Subject id to explain' })
    parseSubject(value: string): string {
        return value
    }

    @Option({
        flags: '--scope <scope>',
        description:
            'Scope: platform (alias global) | project | group | environment | node',
    })
    parseScope(value: string): string {
        return value
    }

    @Option({ flags: '--scope-id <id>', description: 'Scope resource id' })
    parseScopeId(value: string): string {
        return value
    }

    @Option({
        flags: '--permission <permission>',
        description: 'Only explain this permission',
    })
    parsePermission(value: string): string {
        return value
    }

    @Option({
        flags: '--ip <ip>',
        description: 'Request source IP for IP/CIDR conditions',
    })
    parseIp(value: string): string {
        return value
    }

    @Option({
        flags: '--environment-kind <kind>',
        description: 'Request environment kind for environment conditions',
    })
    parseEnvironmentKind(value: string): string {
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
        AccessKeyCreateCommand,
        AccessKeyRotateCommand,
        AccessKeyRevokeCommand,
        AccessExplainCommand,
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
                        'choose `access overview`, `users`, `user`, `roles`, `keys`, `key-create`, `key-rotate`, `key-revoke`, `explain`, `invitations` or `audit`',
                },
            ])
        )
    }
}
