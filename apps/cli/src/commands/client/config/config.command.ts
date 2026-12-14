import { Injectable } from '@nestjs/common'
import { Effect } from 'effect'
import z from 'zod/v4'

import type {
    ConfigApply,
    ConfigDiff,
    ConfigValue,
} from '@deployer/bff-contracts'

import {
    Command,
    Option,
    SubCommand,
} from '../../../runtime/command/effect-command'
import { CommandUsageError } from '../../../runtime/output-errors/errors'
import { CliCommand, globalOptions } from '../../cli-command'

import {
    ConfigCommandService,
    parseConfigValue,
    type ConfigExportView,
} from './config.service'

import type { BffClient } from '../../../client/bff-client'
import type { CredentialStore } from '../../../client/credential-store'
import type { CommandResult } from '../../../runtime/output-errors/cli-output'
import type { CommandError } from '../../../runtime/command/effect-command'

type Requirements = ConfigCommandService | BffClient | CredentialStore

const getInput = z.object({
    args: z.array(z.string()).length(1),
    options: globalOptions,
})

const setInput = z.object({
    args: z.array(z.string()).length(2),
    options: globalOptions,
})

const exportInput = z.object({
    args: z.array(z.string()).max(0),
    options: globalOptions.extend({
        out: z.string().trim().min(1).optional(),
    }),
})

const diffInput = z.object({
    args: z.array(z.string()).max(0),
    options: globalOptions,
})

@SubCommand({
    name: 'get',
    description: 'Read one dotted key of the effective configuration',
})
@Injectable()
export class ConfigGetCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<CommandResult<ConfigValue>, CommandError, Requirements> {
        return Effect.gen(function* () {
            const parsed = getInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const [key] = parsed.data.args
            if (key === undefined) {
                return yield* new CommandUsageError([
                    { path: ['args'], message: 'a config key is required' },
                ])
            }
            const service = yield* ConfigCommandService
            return yield* service.get(key)
        }).pipe(Effect.withSpan('cli.config.get.command'))
    }
}

@SubCommand({
    name: 'set',
    description: 'Validate and apply one dotted configuration key',
})
@Injectable()
export class ConfigSetCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<CommandResult<ConfigApply>, CommandError, Requirements> {
        return Effect.gen(function* () {
            const parsed = setInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const [key, raw] = parsed.data.args
            if (key === undefined || raw === undefined) {
                return yield* new CommandUsageError([
                    {
                        path: ['args'],
                        message: 'a config key and a value are required',
                    },
                ])
            }
            const service = yield* ConfigCommandService
            return yield* service.set(key, parseConfigValue(raw))
        }).pipe(Effect.withSpan('cli.config.set.command'))
    }
}

@SubCommand({
    name: 'export',
    description: 'Write the redacted effective configuration as JSON',
})
@Injectable()
export class ConfigExportCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<ConfigExportView>,
        CommandError,
        Requirements
    > {
        return Effect.gen(function* () {
            const parsed = exportInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const service = yield* ConfigCommandService
            return yield* service.export(parsed.data.options.out)
        }).pipe(Effect.withSpan('cli.config.export.command'))
    }

    @Option({
        flags: '--out <file>',
        description: 'Write the document to this file instead of stdout',
    })
    parseOut(value: string): string {
        return value
    }
}

@SubCommand({
    name: 'diff',
    description: 'Compare the effective configuration with its defaults',
})
@Injectable()
export class ConfigDiffCommand extends CliCommand<Requirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<CommandResult<ConfigDiff>, CommandError, Requirements> {
        return Effect.gen(function* () {
            const parsed = diffInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const service = yield* ConfigCommandService
            return yield* service.diff()
        }).pipe(Effect.withSpan('cli.config.diff.command'))
    }
}

@Command({
    name: 'config',
    description: 'Read, write, export and diff the platform configuration',
    subCommands: [
        ConfigGetCommand,
        ConfigSetCommand,
        ConfigExportCommand,
        ConfigDiffCommand,
    ],
})
@Injectable()
export class ConfigCommand extends CliCommand {
    execute(): Effect.Effect<CommandResult<never>, CommandUsageError> {
        return Effect.fail(
            new CommandUsageError([
                {
                    path: ['command'],
                    message:
                        'choose `config get`, `config set`, `config export` or `config diff`',
                },
            ])
        )
    }
}
