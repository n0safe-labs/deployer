import { Injectable } from '@nestjs/common'
import { Effect } from 'effect'
import z from 'zod/v4'

import type { ServiceList } from '@deployer/bff-contracts'

import { Command, Option, SubCommand } from '../../runtime/effect-command'
import { CommandUsageError } from '../../runtime/errors'
import { CliCommand, globalOptions } from '../cli-command'

import { ServicesCommandService } from './services.service'

import type { BffClient } from '../../client/bff-client'
import type { CredentialStore } from '../../client/credential-store'
import type { CommandResult } from '../../runtime/cli-output'
import type { CommandError } from '../../runtime/effect-command'

const listInput = z.object({
    args: z.array(z.string()).max(0),
    options: globalOptions.extend({
        project: z.string().min(1).optional(),
        limit: z.coerce.number().int().min(1).max(100).default(20),
        offset: z.coerce.number().int().min(0).default(0),
    }),
})

const redeployInput = z.object({
    args: z.array(z.string()).length(1),
    options: globalOptions.extend({
        environment: z.string().min(1).max(128).optional(),
    }),
})

@SubCommand({
    name: 'list',
    description: 'List services, optionally narrowed to one project',
})
@Injectable()
export class ServicesListCommand extends CliCommand<
    ServicesCommandService | BffClient | CredentialStore
> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<ServiceList>,
        CommandError,
        ServicesCommandService | BffClient | CredentialStore
    > {
        return Effect.gen(function* () {
            const parsed = listInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const service = yield* ServicesCommandService
            return yield* service.list({
                ...(parsed.data.options.project === undefined
                    ? {}
                    : { projectId: parsed.data.options.project }),
                limit: parsed.data.options.limit,
                offset: parsed.data.options.offset,
            })
        }).pipe(Effect.withSpan('cli.services.list.command'))
    }

    @Option({
        flags: '--project <id>',
        description: 'Only services of this project',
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
    name: 'redeploy',
    description: 'Start a new release of one service',
})
@Injectable()
export class ServicesRedeployCommand extends CliCommand<
    ServicesCommandService | BffClient | CredentialStore
> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<{
            readonly releaseId: string
            readonly status: string
            readonly message: string
        }>,
        CommandError,
        ServicesCommandService | BffClient | CredentialStore
    > {
        return Effect.gen(function* () {
            const parsed = redeployInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const [serviceId] = parsed.data.args
            if (serviceId === undefined) {
                return yield* new CommandUsageError([
                    { path: ['args'], message: 'a service id is required' },
                ])
            }
            const service = yield* ServicesCommandService
            return yield* service.redeploy({
                serviceId,
                ...(parsed.data.options.environment === undefined
                    ? {}
                    : { environment: parsed.data.options.environment }),
            })
        }).pipe(Effect.withSpan('cli.services.redeploy.command'))
    }

    @Option({
        flags: '--environment <name>',
        description: 'Release into this environment (name, slug or id)',
    })
    parseEnvironment(value: string): string {
        return value
    }
}

@Command({
    name: 'services',
    description: 'List services and redeploy one',
    subCommands: [ServicesListCommand, ServicesRedeployCommand],
})
@Injectable()
export class ServicesCommand extends CliCommand {
    execute(): Effect.Effect<CommandResult<never>, CommandUsageError> {
        return Effect.fail(
            new CommandUsageError([
                {
                    path: ['command'],
                    message: 'choose `services list` or `services redeploy`',
                },
            ])
        )
    }
}
