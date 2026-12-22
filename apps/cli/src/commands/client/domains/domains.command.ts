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

import {
    DomainsCommandService,
    type DomainAdded,
    type DomainRemoval,
    type DomainRow,
    type DomainVerification,
} from './domains.service'

import type { BffClient } from '../../../client/bff-client'
import type { CredentialStore } from '../../../client/credential-store'
import type { CommandError } from '../../../runtime/command/effect-command'
import type { CommandResult } from '../../../runtime/output-errors/cli-output'

type Requirements = DomainsCommandService | BffClient | CredentialStore

const listInput = z.object({
    args: z.array(z.string()).max(1),
    options: globalOptions,
})

const addInput = z.object({
    args: z.array(z.string()).length(2),
    options: globalOptions.extend({
        method: z.enum(['txt_record', 'cname_record']).default('txt_record'),
        primary: z.boolean().default(false),
    }),
})

const domainInput = z.object({
    args: z.array(z.string()).length(2),
    options: globalOptions,
})

@SubCommand({
    name: 'list',
    description: 'List project domains, optionally for one project',
})
@Injectable()
export class DomainsListCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<readonly DomainRow[]>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = listInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const [projectId] = parsed.data.args
            const service = yield* DomainsCommandService
            return yield* service.list({
                ...(projectId === undefined ? {} : { projectId }),
            })
        }).pipe(Effect.withSpan('cli.domains.list.command'))
    }
}

@SubCommand({
    name: 'add',
    description: 'Add a custom domain to a project and print its DNS record',
})
@Injectable()
export class DomainsAddCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<CommandResult<DomainAdded>, CommandError, Requirements> {
        return Effect.gen(function* () {
            const parsed = addInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const [projectId, domain] = parsed.data.args
            if (projectId === undefined || domain === undefined) {
                return yield* new CommandUsageError([
                    {
                        path: ['args'],
                        message: 'a project id and a domain are required',
                    },
                ])
            }
            const service = yield* DomainsCommandService
            return yield* service.add({
                projectId,
                domain,
                verificationMethod: parsed.data.options.method,
                primary: parsed.data.options.primary,
            })
        }).pipe(Effect.withSpan('cli.domains.add.command'))
    }

    @Option({
        flags: '--method <method>',
        description: 'DNS verification record: txt_record | cname_record',
    })
    parseMethod(value: string): string {
        return value
    }

    @Option({
        flags: '--primary',
        description: 'Make this the project’s primary domain',
    })
    parsePrimary(): boolean {
        return true
    }
}

@SubCommand({
    name: 'verify',
    description: 'Check a domain’s DNS record now',
})
@Injectable()
export class DomainsVerifyCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<DomainVerification>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = domainInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const [projectId, domainId] = parsed.data.args
            if (projectId === undefined || domainId === undefined) {
                return yield* new CommandUsageError([
                    {
                        path: ['args'],
                        message: 'a project id and a domain id are required',
                    },
                ])
            }
            const service = yield* DomainsCommandService
            return yield* service.verify({ projectId, domainId })
        }).pipe(Effect.withSpan('cli.domains.verify.command'))
    }
}

@SubCommand({
    name: 'remove',
    description: 'Remove a custom domain from a project',
})
@Injectable()
export class DomainsRemoveCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<CommandResult<DomainRemoval>, CommandError, Requirements> {
        return Effect.gen(function* () {
            const parsed = domainInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const [projectId, domainId] = parsed.data.args
            if (projectId === undefined || domainId === undefined) {
                return yield* new CommandUsageError([
                    {
                        path: ['args'],
                        message: 'a project id and a domain id are required',
                    },
                ])
            }
            const service = yield* DomainsCommandService
            return yield* service.remove({ projectId, domainId })
        }).pipe(Effect.withSpan('cli.domains.remove.command'))
    }
}

@Command({
    name: 'domains',
    description: 'List, add, verify and remove project domains',
    subCommands: [
        DomainsListCommand,
        DomainsAddCommand,
        DomainsVerifyCommand,
        DomainsRemoveCommand,
    ],
})
@Injectable()
export class DomainsCommand extends CliCommand {
    execute(): Effect.Effect<CommandResult<never>, CommandUsageError> {
        return Effect.fail(
            new CommandUsageError([
                {
                    path: ['command'],
                    message:
                        'choose `domains list`, `domains add`, `domains verify` or `domains remove`',
                },
            ])
        )
    }
}
