import { Injectable } from '@nestjs/common'
import { Effect } from 'effect'
import z from 'zod/v4'

import type {
    OrganizationServiceAccount,
    OrganizationServiceAccountIssuedToken,
    OrganizationServiceAccountRotatedToken,
    OrganizationServiceAccounts,
} from '@deployer/bff-contracts'

import {
    Command,
    Option,
    SubCommand,
} from '../../../runtime/command/effect-command'
import { CommandUsageError } from '../../../runtime/output-errors/errors'
import { CliCommand, globalOptions } from '../../cli-command'

import { ServiceAccountsCommandService } from './service-accounts.service'

import type { BffClient } from '../../../client/bff-client'
import type { CredentialStore } from '../../../client/credential-store'
import type { CommandError } from '../../../runtime/command/effect-command'
import type { CommandResult } from '../../../runtime/output-errors/cli-output'

type Requirements = ServiceAccountsCommandService | BffClient | CredentialStore

const organization = z.string().trim().min(1).max(128)
const account = z.string().trim().min(1).max(128)
const token = z.string().trim().min(1).max(128)
const expiresInDays = z.coerce.number().int().min(1).max(365).optional()
const overlapHours = z.coerce.number().int().min(1).max(72).optional()

const listInput = z.object({
    args: z.array(z.string()).max(0),
    options: globalOptions.extend({ organization }),
})

const showInput = z.object({
    args: z.array(z.string()).max(0),
    options: globalOptions.extend({ organization, account }),
})

const createInput = z.object({
    args: z.array(z.string()).max(0),
    options: globalOptions.extend({
        organization,
        name: z.string().trim().min(1).max(80),
        role: z.string().trim().min(1).max(64),
        description: z.string().trim().min(1).max(500).optional(),
        expiresInDays,
    }),
})

const revokeInput = z.object({
    args: z.array(z.string()).max(0),
    options: globalOptions.extend({ organization, account }),
})

const mintTokenInput = z.object({
    args: z.array(z.string()).max(0),
    options: globalOptions.extend({
        organization,
        account,
        name: z.string().trim().min(1).max(100).optional(),
        expiresInDays,
    }),
})

const rotateTokenInput = z.object({
    args: z.array(z.string()).max(0),
    options: globalOptions.extend({
        organization,
        account,
        token,
        expiresInDays,
        overlapHours,
    }),
})

const revokeTokenInput = z.object({
    args: z.array(z.string()).max(0),
    options: globalOptions.extend({ organization, account, token }),
})

@SubCommand({
    name: 'list',
    description: 'List service accounts of an organization',
})
@Injectable()
export class ServiceAccountsListCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<OrganizationServiceAccounts>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = listInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const service = yield* ServiceAccountsCommandService
            return yield* service.list({
                organizationId: parsed.data.options.organization,
            })
        }).pipe(Effect.withSpan('cli.service-accounts.list.command'))
    }

    @Option({
        flags: '--organization <id>',
        description: 'Organization id',
    })
    parseOrganization(value: string): string {
        return value
    }
}

@SubCommand({
    name: 'show',
    description: 'Show one service account with token metadata and memberships',
})
@Injectable()
export class ServiceAccountsShowCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<OrganizationServiceAccount>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = showInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const service = yield* ServiceAccountsCommandService
            return yield* service.show({
                organizationId: parsed.data.options.organization,
                accountId: parsed.data.options.account,
            })
        }).pipe(Effect.withSpan('cli.service-accounts.show.command'))
    }

    @Option({
        flags: '--organization <id>',
        description: 'Organization id',
    })
    parseOrganization(value: string): string {
        return value
    }

    @Option({
        flags: '--account <id>',
        description: 'Service account id',
    })
    parseAccount(value: string): string {
        return value
    }
}

@SubCommand({
    name: 'create',
    description: 'Create a service account (no token is created)',
})
@Injectable()
export class ServiceAccountsCreateCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<OrganizationServiceAccount>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = createInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const opts = parsed.data.options
            const service = yield* ServiceAccountsCommandService
            return yield* service.create({
                organizationId: opts.organization,
                name: opts.name,
                role: opts.role,
                ...(opts.description === undefined
                    ? {}
                    : { description: opts.description }),
                ...(opts.expiresInDays === undefined
                    ? {}
                    : { expiresInDays: opts.expiresInDays }),
            })
        }).pipe(Effect.withSpan('cli.service-accounts.create.command'))
    }

    @Option({
        flags: '--organization <id>',
        description: 'Organization id',
    })
    parseOrganization(value: string): string {
        return value
    }

    @Option({ flags: '--name <name>', description: 'Service account name' })
    parseName(value: string): string {
        return value
    }

    @Option({ flags: '--role <role>', description: 'Role for the account' })
    parseRole(value: string): string {
        return value
    }

    @Option({
        flags: '--description <text>',
        description: 'Optional description',
    })
    parseDescription(value: string): string {
        return value
    }

    @Option({
        flags: '--expires-in-days <days>',
        description: 'Account lifetime in days (1-365)',
    })
    parseExpiresInDays(value: string): string {
        return value
    }
}

@SubCommand({
    name: 'revoke',
    description: 'Revoke a service account and its active tokens',
})
@Injectable()
export class ServiceAccountsRevokeCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<{ readonly revoked: true }>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = revokeInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const service = yield* ServiceAccountsCommandService
            return yield* service.revoke({
                organizationId: parsed.data.options.organization,
                accountId: parsed.data.options.account,
            })
        }).pipe(Effect.withSpan('cli.service-accounts.revoke.command'))
    }

    @Option({
        flags: '--organization <id>',
        description: 'Organization id',
    })
    parseOrganization(value: string): string {
        return value
    }

    @Option({
        flags: '--account <id>',
        description: 'Service account id',
    })
    parseAccount(value: string): string {
        return value
    }
}

@SubCommand({
    name: 'mint-token',
    description: 'Mint a bearer token (raw token shown once)',
})
@Injectable()
export class ServiceAccountsMintTokenCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<OrganizationServiceAccountIssuedToken>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = mintTokenInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const opts = parsed.data.options
            const service = yield* ServiceAccountsCommandService
            return yield* service.mintToken({
                organizationId: opts.organization,
                accountId: opts.account,
                ...(opts.name === undefined ? {} : { name: opts.name }),
                ...(opts.expiresInDays === undefined
                    ? {}
                    : { expiresInDays: opts.expiresInDays }),
            })
        }).pipe(Effect.withSpan('cli.service-accounts.mint-token.command'))
    }

    @Option({
        flags: '--organization <id>',
        description: 'Organization id',
    })
    parseOrganization(value: string): string {
        return value
    }

    @Option({
        flags: '--account <id>',
        description: 'Service account id',
    })
    parseAccount(value: string): string {
        return value
    }

    @Option({
        flags: '--name <name>',
        description: 'Optional token name',
    })
    parseName(value: string): string {
        return value
    }

    @Option({
        flags: '--expires-in-days <days>',
        description: 'Token lifetime in days (1-365)',
    })
    parseExpiresInDays(value: string): string {
        return value
    }
}

@SubCommand({
    name: 'rotate-token',
    description: 'Rotate a bearer token (new raw token shown once)',
})
@Injectable()
export class ServiceAccountsRotateTokenCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<OrganizationServiceAccountRotatedToken>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = rotateTokenInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const opts = parsed.data.options
            const service = yield* ServiceAccountsCommandService
            return yield* service.rotateToken({
                organizationId: opts.organization,
                accountId: opts.account,
                tokenId: opts.token,
                ...(opts.expiresInDays === undefined
                    ? {}
                    : { expiresInDays: opts.expiresInDays }),
                ...(opts.overlapHours === undefined
                    ? {}
                    : { overlapHours: opts.overlapHours }),
            })
        }).pipe(Effect.withSpan('cli.service-accounts.rotate-token.command'))
    }

    @Option({
        flags: '--organization <id>',
        description: 'Organization id',
    })
    parseOrganization(value: string): string {
        return value
    }

    @Option({
        flags: '--account <id>',
        description: 'Service account id',
    })
    parseAccount(value: string): string {
        return value
    }

    @Option({ flags: '--token <id>', description: 'Token id to rotate' })
    parseToken(value: string): string {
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
        description: 'Old token overlap in hours (1-72)',
    })
    parseOverlapHours(value: string): string {
        return value
    }
}

@SubCommand({
    name: 'revoke-token',
    description: 'Revoke one bearer token',
})
@Injectable()
export class ServiceAccountsRevokeTokenCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<{ readonly revoked: true }>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = revokeTokenInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const opts = parsed.data.options
            const service = yield* ServiceAccountsCommandService
            return yield* service.revokeToken({
                organizationId: opts.organization,
                accountId: opts.account,
                tokenId: opts.token,
            })
        }).pipe(Effect.withSpan('cli.service-accounts.revoke-token.command'))
    }

    @Option({
        flags: '--organization <id>',
        description: 'Organization id',
    })
    parseOrganization(value: string): string {
        return value
    }

    @Option({
        flags: '--account <id>',
        description: 'Service account id',
    })
    parseAccount(value: string): string {
        return value
    }

    @Option({ flags: '--token <id>', description: 'Token id to revoke' })
    parseToken(value: string): string {
        return value
    }
}

@Command({
    name: 'service-accounts',
    description: 'Organization service accounts and bearer tokens',
    subCommands: [
        ServiceAccountsListCommand,
        ServiceAccountsShowCommand,
        ServiceAccountsCreateCommand,
        ServiceAccountsRevokeCommand,
        ServiceAccountsMintTokenCommand,
        ServiceAccountsRotateTokenCommand,
        ServiceAccountsRevokeTokenCommand,
    ],
})
@Injectable()
export class ServiceAccountsCommand extends CliCommand {
    execute(): Effect.Effect<CommandResult<never>, CommandUsageError> {
        return Effect.fail(
            new CommandUsageError([
                {
                    path: ['command'],
                    message:
                        'choose `service-accounts list`, `show`, `create`, `revoke`, `mint-token`, `rotate-token` or `revoke-token`',
                },
            ])
        )
    }
}
