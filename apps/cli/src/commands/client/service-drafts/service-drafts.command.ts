import { Injectable } from '@nestjs/common'
import { Effect } from 'effect'
import z from 'zod/v4'

import type { ServiceDraftListOutput } from '@deployer/bff-contracts'

import {
    Command,
    Option,
    SubCommand,
} from '../../../runtime/command/effect-command'
import { CommandUsageError } from '../../../runtime/output-errors/errors'
import { CliCommand, globalOptions } from '../../cli-command'

import {
    ServiceDraftsCommandService,
    type ServiceDraftRecord,
} from './service-drafts.service'

import type { BffClient } from '../../../client/bff-client'
import type { CredentialStore } from '../../../client/credential-store'
import type { CommandError } from '../../../runtime/command/effect-command'
import type { CommandResult } from '../../../runtime/output-errors/cli-output'

const listInput = z.object({
    args: z.array(z.string()).max(0),
    options: globalOptions.extend({
        project: z.string().min(1).optional(),
        group: z.string().min(1).optional(),
        limit: z.coerce.number().int().min(1).max(100).default(20),
        offset: z.coerce.number().int().min(0).default(0),
    }),
})

const updateInput = z.object({
    args: z.array(z.string()).length(1),
    options: globalOptions.extend({
        revision: z.coerce.number().int().min(1),
        name: z.string().trim().min(1).max(100).optional(),
        description: z.string().trim().max(500).optional(),
        port: z.coerce.number().int().min(1).max(65535).optional(),
    }),
})

const publishInput = z.object({
    args: z.array(z.string()).length(1),
    options: globalOptions.extend({
        revision: z.coerce.number().int().min(1),
    }),
})

const discardInput = z.object({
    args: z.array(z.string()).length(1),
    options: globalOptions.extend({
        revision: z.coerce.number().int().min(1),
        yes: z.boolean().default(false),
    }),
})

@SubCommand({
    name: 'list',
    description: 'List server-persisted service drafts',
})
@Injectable()
export class ServiceDraftsListCommand extends CliCommand<
    ServiceDraftsCommandService | BffClient | CredentialStore
> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<ServiceDraftListOutput>,
        CommandError,
        ServiceDraftsCommandService | BffClient | CredentialStore
    > {
        return Effect.gen(function* () {
            const parsed = listInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const service = yield* ServiceDraftsCommandService
            return yield* service.list({
                ...(parsed.data.options.project === undefined
                    ? {}
                    : { projectId: parsed.data.options.project }),
                ...(parsed.data.options.group === undefined
                    ? {}
                    : { groupId: parsed.data.options.group }),
                limit: parsed.data.options.limit,
                offset: parsed.data.options.offset,
            })
        }).pipe(Effect.withSpan('cli.service-drafts.list.command'))
    }

    @Option({
        flags: '--project <id>',
        description: 'Only drafts of this project',
    })
    parseProject(value: string): string {
        return value
    }

    @Option({ flags: '--group <id>', description: 'Only drafts in this group' })
    parseGroup(value: string): string {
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
    name: 'update',
    description: 'Update a draft service at an expected revision',
})
@Injectable()
export class ServiceDraftsUpdateCommand extends CliCommand<
    ServiceDraftsCommandService | BffClient | CredentialStore
> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<ServiceDraftRecord>,
        CommandError,
        ServiceDraftsCommandService | BffClient | CredentialStore
    > {
        return Effect.gen(function* () {
            const parsed = updateInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const [draftId] = parsed.data.args
            if (draftId === undefined) {
                return yield* new CommandUsageError([
                    { path: ['args'], message: 'a draft id is required' },
                ])
            }
            const service = yield* ServiceDraftsCommandService
            return yield* service.update({
                draftId,
                expectedRevision: parsed.data.options.revision,
                ...(parsed.data.options.name === undefined
                    ? {}
                    : { name: parsed.data.options.name }),
                ...(parsed.data.options.description === undefined
                    ? {}
                    : { description: parsed.data.options.description }),
                ...(parsed.data.options.port === undefined
                    ? {}
                    : { port: parsed.data.options.port }),
            })
        }).pipe(Effect.withSpan('cli.service-drafts.update.command'))
    }

    @Option({ flags: '--revision <n>', description: 'Expected draft revision' })
    parseRevision(value: string): string {
        return value
    }

    @Option({ flags: '--name <name>', description: 'New service name' })
    parseName(value: string): string {
        return value
    }

    @Option({ flags: '--description <text>', description: 'New description' })
    parseDescription(value: string): string {
        return value
    }

    @Option({ flags: '--port <port>', description: 'Container port' })
    parsePort(value: string): string {
        return value
    }
}

@SubCommand({
    name: 'publish',
    description: 'Publish a draft service at an expected revision',
})
@Injectable()
export class ServiceDraftsPublishCommand extends CliCommand<
    ServiceDraftsCommandService | BffClient | CredentialStore
> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<ServiceDraftRecord>,
        CommandError,
        ServiceDraftsCommandService | BffClient | CredentialStore
    > {
        return Effect.gen(function* () {
            const parsed = publishInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const [draftId] = parsed.data.args
            if (draftId === undefined) {
                return yield* new CommandUsageError([
                    { path: ['args'], message: 'a draft id is required' },
                ])
            }
            const service = yield* ServiceDraftsCommandService
            return yield* service.publish({
                draftId,
                expectedRevision: parsed.data.options.revision,
            })
        }).pipe(Effect.withSpan('cli.service-drafts.publish.command'))
    }

    @Option({ flags: '--revision <n>', description: 'Expected draft revision' })
    parseRevision(value: string): string {
        return value
    }
}

@SubCommand({
    name: 'discard',
    description: 'Discard a draft service (requires --yes)',
})
@Injectable()
export class ServiceDraftsDiscardCommand extends CliCommand<
    ServiceDraftsCommandService | BffClient | CredentialStore
> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<{ readonly success: boolean }>,
        CommandError,
        ServiceDraftsCommandService | BffClient | CredentialStore
    > {
        return Effect.gen(function* () {
            const parsed = discardInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const [draftId] = parsed.data.args
            if (draftId === undefined) {
                return yield* new CommandUsageError([
                    { path: ['args'], message: 'a draft id is required' },
                ])
            }
            const service = yield* ServiceDraftsCommandService
            return yield* service.discard({
                draftId,
                expectedRevision: parsed.data.options.revision,
                yes: parsed.data.options.yes,
            })
        }).pipe(Effect.withSpan('cli.service-drafts.discard.command'))
    }

    @Option({ flags: '--revision <n>', description: 'Expected draft revision' })
    parseRevision(value: string): string {
        return value
    }

    @Option({ flags: '--yes', description: 'Confirm the discard' })
    parseYes(): boolean {
        return true
    }
}

@Command({
    name: 'service-drafts',
    description:
        'List, update, publish and discard server-persisted service drafts',
    subCommands: [
        ServiceDraftsListCommand,
        ServiceDraftsUpdateCommand,
        ServiceDraftsPublishCommand,
        ServiceDraftsDiscardCommand,
    ],
})
@Injectable()
export class ServiceDraftsCommand extends CliCommand {
    execute(): Effect.Effect<CommandResult<never>, CommandUsageError> {
        return Effect.fail(
            new CommandUsageError([
                {
                    path: ['command'],
                    message:
                        'choose `service-drafts list|update|publish|discard`',
                },
            ])
        )
    }
}
