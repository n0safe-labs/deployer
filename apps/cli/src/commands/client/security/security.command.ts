import { Injectable } from '@nestjs/common'
import { Effect } from 'effect'
import z from 'zod/v4'

import type { OrganizationMfaPolicyView } from '@deployer/bff-contracts'

import {
    Command,
    Option,
    SubCommand,
} from '../../../runtime/command/effect-command'
import { CommandUsageError } from '../../../runtime/output-errors/errors'
import { CliCommand, globalOptions } from '../../cli-command'

import {
    SecurityCommandService,
    type SecurityMfaPolicyResult,
} from './security.service'

import type { BffClient } from '../../../client/bff-client'
import type { CredentialStore } from '../../../client/credential-store'
import type { CommandError } from '../../../runtime/command/effect-command'
import type { CommandResult } from '../../../runtime/output-errors/cli-output'

type Requirements = SecurityCommandService | BffClient | CredentialStore

const csvList = z.string().transform((value) =>
    value
        .split(',')
        .map((entry) => entry.trim())
        .filter((entry) => entry.length > 0)
)

const mfaShowInput = z.object({
    args: z.array(z.string()).max(0),
    options: globalOptions.extend({
        organization: z.string().trim().min(1).max(128).optional(),
    }),
})

const mfaSetInput = z.object({
    args: z.array(z.string()).max(0),
    options: globalOptions.extend({
        enabled: z
            .enum(['true', 'false'])
            .transform((value) => value === 'true'),
        factor: z.enum(['totp', 'passkey', 'either']),
        roles: csvList.optional(),
        projects: csvList.optional(),
        organization: z.string().trim().min(1).max(128).optional(),
    }),
})

const mfaResetInput = z.object({
    args: z.array(z.string()).max(0),
    options: globalOptions.extend({
        organization: z.string().trim().min(1).max(128),
    }),
})

@SubCommand({
    name: 'mfa-show',
    description: 'Show the platform or organization MFA policy',
})
@Injectable()
export class SecurityMfaShowCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<SecurityMfaPolicyResult>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = mfaShowInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const service = yield* SecurityCommandService
            return yield* service.mfaShow({
                ...(parsed.data.options.organization === undefined
                    ? {}
                    : { organizationId: parsed.data.options.organization }),
            })
        }).pipe(Effect.withSpan('cli.security.mfa-show.command'))
    }

    @Option({
        flags: '--organization <id>',
        description: 'Read the organization policy view for this organization',
    })
    parseOrganization(value: string): string {
        return value
    }
}

@SubCommand({
    name: 'mfa-set',
    description: 'Set the platform or organization MFA policy',
})
@Injectable()
export class SecurityMfaSetCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<SecurityMfaPolicyResult>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = mfaSetInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const opts = parsed.data.options
            const service = yield* SecurityCommandService
            return yield* service.mfaSet({
                enabled: opts.enabled,
                factor: opts.factor,
                roles: opts.roles ?? [],
                projects: opts.projects ?? [],
                ...(opts.organization === undefined
                    ? {}
                    : { organizationId: opts.organization }),
            })
        }).pipe(Effect.withSpan('cli.security.mfa-set.command'))
    }

    @Option({
        flags: '--enabled <true|false>',
        description: 'Require the second factor',
    })
    parseEnabled(value: string): string {
        return value
    }

    @Option({
        flags: '--factor <factor>',
        description: 'Allowed factor: totp | passkey | either',
    })
    parseFactor(value: string): string {
        return value
    }

    @Option({
        flags: '--roles <roles>',
        description: 'Comma-separated roles (empty means all roles)',
    })
    parseRoles(value: string): string {
        return value
    }

    @Option({
        flags: '--projects <projects>',
        description: 'Comma-separated project ids (empty means all projects)',
    })
    parseProjects(value: string): string {
        return value
    }

    @Option({
        flags: '--organization <id>',
        description: 'Set the organization override for this organization',
    })
    parseOrganization(value: string): string {
        return value
    }
}

@SubCommand({
    name: 'mfa-reset',
    description: 'Clear an organization MFA policy override',
})
@Injectable()
export class SecurityMfaResetCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<OrganizationMfaPolicyView>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = mfaResetInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const service = yield* SecurityCommandService
            return yield* service.mfaReset({
                organizationId: parsed.data.options.organization,
            })
        }).pipe(Effect.withSpan('cli.security.mfa-reset.command'))
    }

    @Option({
        flags: '--organization <id>',
        description: 'Organization whose override is cleared',
    })
    parseOrganization(value: string): string {
        return value
    }
}

@Command({
    name: 'security',
    description: 'Platform and organization sign-in security policy',
    subCommands: [
        SecurityMfaShowCommand,
        SecurityMfaSetCommand,
        SecurityMfaResetCommand,
    ],
})
@Injectable()
export class SecurityCommand extends CliCommand {
    execute(): Effect.Effect<CommandResult<never>, CommandUsageError> {
        return Effect.fail(
            new CommandUsageError([
                {
                    path: ['command'],
                    message:
                        'choose `security mfa-show`, `mfa-set` or `mfa-reset`',
                },
            ])
        )
    }
}
