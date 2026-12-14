import { Injectable } from '@nestjs/common'
import { Effect } from 'effect'
import z from 'zod/v4'

import type { ProjectVariablesView } from '@deployer/bff-contracts'

import {
    Command,
    Option,
    SubCommand,
} from '../../../runtime/command/effect-command'
import { CommandUsageError } from '../../../runtime/output-errors/errors'
import { CliCommand, globalOptions } from '../../cli-command'

import {
    EnvCommandService,
    type EnvSetView,
    type EnvUnsetView,
} from './env.service'

import type { BffClient } from '../../../client/bff-client'
import type { CredentialStore } from '../../../client/credential-store'
import type { CommandResult } from '../../../runtime/output-errors/cli-output'
import type { CommandError } from '../../../runtime/command/effect-command'

type Requirements = EnvCommandService | BffClient | CredentialStore

const listInput = z.object({
    args: z.array(z.string()).length(2),
    options: globalOptions,
})

const setInput = z.object({
    args: z.array(z.string()).min(3),
    options: globalOptions.extend({
        secret: z.string().trim().min(1).optional(),
    }),
})

const unsetInput = z.object({
    args: z.array(z.string()).min(3),
    options: globalOptions,
})

@SubCommand({
    name: 'list',
    description: 'List one service environment’s variables (secrets masked)',
})
@Injectable()
export class EnvListCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<ProjectVariablesView>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = listInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const [serviceId, environmentId] = parsed.data.args
            if (serviceId === undefined || environmentId === undefined) {
                return yield* new CommandUsageError([
                    {
                        path: ['args'],
                        message:
                            'a service id and an environment id are required',
                    },
                ])
            }
            const service = yield* EnvCommandService
            return yield* service.list(serviceId, environmentId)
        }).pipe(Effect.withSpan('cli.env.list.command'))
    }
}

@SubCommand({
    name: 'set',
    description:
        'Create or update KEY=VALUE variables on one service environment',
})
@Injectable()
export class EnvSetCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<CommandResult<EnvSetView>, CommandError, Requirements> {
        return Effect.gen(function* () {
            const parsed = setInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const [serviceId, environmentId, ...pairs] = parsed.data.args
            if (
                serviceId === undefined ||
                environmentId === undefined ||
                pairs.length === 0
            ) {
                return yield* new CommandUsageError([
                    {
                        path: ['args'],
                        message:
                            'a service id, an environment id and at least one KEY=VALUE are required',
                    },
                ])
            }
            const service = yield* EnvCommandService
            return yield* service.set(
                serviceId,
                environmentId,
                pairs,
                secretKeys(parsed.data.options.secret)
            )
        }).pipe(Effect.withSpan('cli.env.set.command'))
    }

    @Option({
        flags: '--secret <keys>',
        description: 'Comma-separated keys whose values are secrets',
    })
    parseSecret(value: string): string {
        return value
    }
}

@SubCommand({
    name: 'unset',
    description: 'Remove variables from one service environment',
})
@Injectable()
export class EnvUnsetCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<CommandResult<EnvUnsetView>, CommandError, Requirements> {
        return Effect.gen(function* () {
            const parsed = unsetInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const [serviceId, environmentId, ...keys] = parsed.data.args
            if (
                serviceId === undefined ||
                environmentId === undefined ||
                keys.length === 0
            ) {
                return yield* new CommandUsageError([
                    {
                        path: ['args'],
                        message:
                            'a service id, an environment id and at least one key are required',
                    },
                ])
            }
            const service = yield* EnvCommandService
            return yield* service.unset(serviceId, environmentId, keys)
        }).pipe(Effect.withSpan('cli.env.unset.command'))
    }
}

function secretKeys(value: string | undefined): readonly string[] {
    if (value === undefined) return []
    return value
        .split(',')
        .map((key) => key.trim())
        .filter((key) => key.length > 0)
}

@Command({
    name: 'env',
    description: 'Read and write a service environment’s variables',
    subCommands: [EnvListCommand, EnvSetCommand, EnvUnsetCommand],
})
@Injectable()
export class EnvCommand extends CliCommand {
    execute(): Effect.Effect<CommandResult<never>, CommandUsageError> {
        return Effect.fail(
            new CommandUsageError([
                {
                    path: ['command'],
                    message: 'choose `env list`, `env set` or `env unset`',
                },
            ])
        )
    }
}
