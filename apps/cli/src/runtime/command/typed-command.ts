import {
    Command as CommanderCommand,
    Option as CommanderOption,
} from 'commander'
import { Effect, Schema } from 'effect'

import { CommandUsageError } from '../output-errors/errors'
import type { CommandResult } from '../output-errors/cli-output'

export type CliDecoder<A> = {
    readonly decode: (value: unknown) => Effect.Effect<A, CommandUsageError>
}

/** Decode untrusted Commander input through Effect Schema. */
export function schemaDecoder<A, I>(
    schema: Schema.Schema<A, I, never>
): CliDecoder<A> {
    return {
        decode: (value) =>
            Schema.decodeUnknown(schema)(value).pipe(
                Effect.mapError(
                    (error) =>
                        new CommandUsageError([
                            { path: [], message: String(error) },
                        ])
                )
            ),
    }
}

export type CliArgument<
    A,
    Optional extends boolean = false,
    Variadic extends boolean = false,
> = {
    readonly name: string
    readonly description: string
    readonly optional: Optional
    readonly variadic: Variadic
    readonly decode: CliDecoder<A>
}

export function argument<A>(
    name: string,
    description: string,
    decode: CliDecoder<A>
): CliArgument<A> {
    return { name, description, optional: false, variadic: false, decode }
}

export function optionalArgument<A>(
    name: string,
    description: string,
    decode: CliDecoder<A>
): CliArgument<A | undefined, true> {
    return {
        name,
        description,
        optional: true,
        variadic: false,
        decode: {
            decode: (value) =>
                value === undefined
                    ? Effect.succeed(undefined)
                    : decode.decode(value),
        },
    }
}

export function variadicArgument<A>(
    name: string,
    description: string,
    decode: CliDecoder<readonly A[]>
): CliArgument<readonly A[], false, true> {
    return {
        name,
        description,
        optional: false,
        variadic: true,
        decode,
    }
}

export type CliOption<A, Optional extends boolean = false> = {
    readonly flags: string
    readonly description: string
    readonly optional: Optional
    readonly defaultValue?: A
    readonly decode: CliDecoder<A>
}

export function requiredOption<A>(
    flags: string,
    description: string,
    decode: CliDecoder<A>
): CliOption<A> {
    return { flags, description, optional: false, decode }
}

export function optionalOption<A>(
    flags: string,
    description: string,
    decode: CliDecoder<A>
): CliOption<A, true> {
    return { flags, description, optional: true, decode }
}

export function defaultOption<A>(
    flags: string,
    description: string,
    decode: CliDecoder<A>,
    defaultValue: A
): CliOption<A> {
    return { flags, description, optional: false, defaultValue, decode }
}

type AnyArgument = CliArgument<unknown, boolean, boolean>
type AnyOption = CliOption<unknown, boolean>

type ArgumentsOf<Arguments extends readonly AnyArgument[]> = {
    readonly [Index in keyof Arguments]: Arguments[Index] extends CliArgument<
        infer Value,
        boolean,
        boolean
    >
        ? Value
        : never
}

type OptionsOf<Options extends Record<string, AnyOption>> = {
    readonly [Key in keyof Options]: Options[Key] extends CliOption<
        infer Value,
        infer Optional
    >
        ? Optional extends true
            ? Value | undefined
            : Value
        : never
}

export type CliEffectRunner = <Error, Requirements>(
    commandPath: string,
    globalOptions: unknown,
    effect: Effect.Effect<CommandResult<unknown>, Error, Requirements>
) => Promise<void>

export type CliCommandNode = {
    readonly name: string
    readonly description: string
    readonly register: (
        parent: CommanderCommand,
        parentPath: readonly string[],
        run: CliEffectRunner
    ) => void
}

export type CliCommandGroup = CliCommandNode & {
    readonly commands: readonly CliCommandNode[]
}

export function defineCommand<
    const Arguments extends readonly AnyArgument[],
    const Options extends Record<string, AnyOption>,
    Error,
    Requirements,
>(definition: {
    readonly name: string
    readonly description: string
    readonly args: Arguments
    readonly options: Options
    readonly execute: (input: {
        readonly args: ArgumentsOf<Arguments>
        readonly options: OptionsOf<Options>
    }) => Effect.Effect<CommandResult<unknown>, Error, Requirements>
}): CliCommandNode {
    return {
        name: definition.name,
        description: definition.description,
        register: (parent, parentPath, run) => {
            const command = new CommanderCommand(definition.name).description(
                definition.description
            )

            for (const item of definition.args) {
                const syntax = item.variadic
                    ? item.optional
                        ? '[' + item.name + '...]'
                        : '<' + item.name + '...>'
                    : item.optional
                      ? '[' + item.name + ']'
                      : '<' + item.name + '>'
                command.argument(syntax, item.description)
            }

            for (const item of Object.values(definition.options)) {
                command.addOption(
                    new CommanderOption(item.flags, item.description)
                )
            }

            parent.addCommand(command)
            const commandPath = [...parentPath, definition.name].join(' ')

            command.action(async (...actionValues: unknown[]) => {
                const candidate = actionValues.at(-1)
                const parsedCommand =
                    candidate instanceof CommanderCommand ? candidate : command
                const rawArguments = actionValues.slice(
                    0,
                    candidate instanceof CommanderCommand ? -1 : undefined
                )

                const effect = Effect.gen(function* () {
                    const args = yield* decodeArguments(
                        definition.args,
                        rawArguments
                    )
                    const options = yield* decodeOptions(
                        definition.options,
                        parsedCommand.opts()
                    )
                    return yield* definition.execute({ args, options })
                }).pipe(
                    Effect.withSpan(
                        'cli.' + commandPath.split(' ').join('.')
                    )
                )

                await run(
                    commandPath,
                    parsedCommand.optsWithGlobals(),
                    effect
                )
            })
        },
    }
}

export function defineCommandGroup(definition: {
    readonly name: string
    readonly description: string
    readonly commands: readonly CliCommandNode[]
}): CliCommandGroup {
    return {
        name: definition.name,
        description: definition.description,
        commands: definition.commands,
        register: (parent, parentPath, run) => {
            const group = new CommanderCommand(definition.name).description(
                definition.description
            )
            parent.addCommand(group)
            const path = [...parentPath, definition.name]

            for (const child of definition.commands) {
                child.register(group, path, run)
            }

            group.action(() => group.help())
        },
    }
}

function decodeArguments<Arguments extends readonly AnyArgument[]>(
    definitions: Arguments,
    rawValues: readonly unknown[]
): Effect.Effect<ArgumentsOf<Arguments>, CommandUsageError> {
    return Effect.forEach(definitions, (definition, index) => {
        const value = definition.variadic
            ? (rawValues[index] ?? [])
            : rawValues[index]

        if (value === undefined && definition.optional) {
            return Effect.succeed(undefined)
        }

        if (value === undefined) {
            return Effect.fail(
                new CommandUsageError([
                    {
                        path: ['args', index],
                        message:
                            'argument ' + definition.name + ' is required',
                    },
                ])
            )
        }

        return definition.decode(value).pipe(
            Effect.mapError((error) =>
                rebaseUsageError(error, ['args', index])
            )
        )
    }).pipe(Effect.map((values) => values as ArgumentsOf<Arguments>))
}

function decodeOptions<Options extends Record<string, AnyOption>>(
    definitions: Options,
    rawValues: Readonly<Record<string, unknown>>
): Effect.Effect<OptionsOf<Options>, CommandUsageError> {
    const entries = Object.entries(definitions) as [
        keyof Options & string,
        Options[keyof Options],
    ][]

    return Effect.forEach(entries, ([key, definition]) => {
        const value = rawValues[key]

        if (value === undefined) {
            if (definition.defaultValue !== undefined) {
                return Effect.succeed(definition.defaultValue)
            }

            if (definition.optional) return Effect.succeed(undefined)

            return Effect.fail(
                new CommandUsageError([
                    {
                        path: ['options', key],
                        message:
                            'option ' + definition.flags + ' is required',
                    },
                ])
            )
        }

        return definition.decode(value).pipe(
            Effect.mapError((error) =>
                rebaseUsageError(error, ['options', key])
            )
        )
    }).pipe(
        Effect.map(
            (values) =>
                Object.fromEntries(
                    entries.map(([key], index) => [key, values[index]])
                ) as OptionsOf<Options>
        )
    )
}

function rebaseUsageError(
    error: CommandUsageError,
    prefix: readonly PropertyKey[]
): CommandUsageError {
    return new CommandUsageError(
        error.issues.map((issue) => ({
            path: [...prefix, ...issue.path],
            message: issue.message,
        }))
    )
}
