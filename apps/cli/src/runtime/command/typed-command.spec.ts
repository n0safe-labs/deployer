import { Command as CommanderCommand } from 'commander'
import { Cause, Effect, Exit, Schema } from 'effect'
import { describe, expect, it } from 'vitest'

import { CommandUsageError } from '../output-errors/errors'
import type { CommandResult } from '../output-errors/cli-output'

import {
    argument,
    defaultOption,
    defineCommand,
    schemaDecoder,
    type CliEffectRunner,
} from './typed-command'

const string = schemaDecoder(Schema.String)
const positiveInteger = schemaDecoder(
    Schema.NumberFromString.pipe(
        Schema.int(),
        Schema.greaterThanOrEqualTo(1)
    )
)

function register(
    command: ReturnType<typeof defineCommand>,
    exits: Exit.Exit<CommandResult<unknown>, unknown>[],
    paths: string[]
): CommanderCommand {
    const program = new CommanderCommand('deployer')
    const runner: CliEffectRunner = async (commandPath, _globals, effect) => {
        paths.push(commandPath)
        exits.push(
            await Effect.runPromiseExit(
                effect as Effect.Effect<
                    CommandResult<unknown>,
                    unknown,
                    never
                >
            )
        )
    }

    command.register(program, [], runner)
    return program
}

describe('typed CLI command definitions', () => {
    it('decodes positional arguments, defaults and option values before executing', async () => {
        const exits: Exit.Exit<CommandResult<unknown>, unknown>[] = []
        const paths: string[] = []
        const command = defineCommand({
            name: 'show',
            description: 'Show one service',
            args: [argument('serviceId', 'Service id', string)] as const,
            options: {
                limit: defaultOption(
                    '--limit <count>',
                    'Maximum rows',
                    positiveInteger,
                    10
                ),
            },
            execute: ({ args, options }) =>
                Effect.succeed({
                    data: {
                        serviceId: args[0],
                        limit: options.limit,
                    },
                    human: 'ok',
                }),
        })
        const program = register(command, exits, paths)

        await program.parseAsync(
            ['node', 'deployer', 'show', 'service-1', '--limit', '4'],
            { from: 'node' }
        )

        expect(paths).toEqual(['show'])
        expect(exits).toHaveLength(1)
        const exit = exits[0]
        expect(exit).toBeDefined()
        if (exit !== undefined && Exit.isSuccess(exit)) {
            expect(exit.value.data).toEqual({
                serviceId: 'service-1',
                limit: 4,
            })
        } else {
            throw new Error('expected command to succeed')
        }
    })

    it('returns a typed usage failure for invalid option values', async () => {
        const exits: Exit.Exit<CommandResult<unknown>, unknown>[] = []
        const paths: string[] = []
        const command = defineCommand({
            name: 'show',
            description: 'Show one service',
            args: [argument('serviceId', 'Service id', string)] as const,
            options: {
                limit: defaultOption(
                    '--limit <count>',
                    'Maximum rows',
                    positiveInteger,
                    10
                ),
            },
            execute: ({ args, options }) =>
                Effect.succeed({
                    data: { serviceId: args[0], limit: options.limit },
                    human: 'ok',
                }),
        })
        const program = register(command, exits, paths)

        await program.parseAsync(
            ['node', 'deployer', 'show', 'service-1', '--limit', '0'],
            { from: 'node' }
        )

        const exit = exits[0]
        expect(exit).toBeDefined()
        if (exit !== undefined && Exit.isFailure(exit)) {
            const error = Cause.findErrorOption(exit.cause)
            expect(error._tag).toBe('Some')
            if (error._tag === 'Some') {
                expect(error.value).toBeInstanceOf(CommandUsageError)
            }
        } else {
            throw new Error('expected a typed usage failure')
        }
    })
})
