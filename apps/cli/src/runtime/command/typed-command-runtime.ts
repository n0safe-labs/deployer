import { Command as CommanderCommand } from 'commander'
import { Cause, Effect, Exit, Schema } from 'effect'

import { Actor } from '@n0safe-labs/effect-core'

import { handle, provideRequest } from '@deployer/effect-orpc'
import type { EffectHostShape } from '@deployer/nest-effect'

import { DeploymentMode } from '../config/deployment-mode'
import {
    createCliOutput,
    CliOutput,
    type CommandResult,
} from '../output-errors/cli-output'
import {
    exitCodeForExit,
    toCliFailure,
    CommandUsageError,
} from '../output-errors/errors'
import { CLI_VERSION } from '../version'
import { CliSignals } from './cli-signals'
import type { CliCommandNode } from './typed-command'

const globalOptionsSchema = Schema.Struct({
    json: Schema.optional(Schema.Boolean),
    quiet: Schema.optional(Schema.Boolean),
    verbose: Schema.optional(Schema.Boolean),
    yes: Schema.optional(Schema.Boolean),
    color: Schema.optional(Schema.Boolean),
    env: Schema.optional(Schema.Literal('production', 'local')),
    imageSource: Schema.optional(Schema.Literal('registry', 'local-build')),
    api: Schema.optional(Schema.String),
    orchestrator: Schema.optional(Schema.String),
    setupUrl: Schema.optional(Schema.String),
    relay: Schema.optional(Schema.String),
    registry: Schema.optional(Schema.String),
    config: Schema.optional(Schema.String),
    correlationId: Schema.optional(Schema.String),
})

type GlobalOptions = Schema.Schema.Type<typeof globalOptionsSchema>
type RawOptions = Readonly<Record<string, unknown>>

/**
 * The one async boundary for descriptor-based commands. The command itself
 * remains an Effect program; this adapter supplies the same request context,
 * output service, cancellation and exit-code mapping as legacy commands.
 */
export async function runTypedEffectCommand<Error, Requirements>(
    host: EffectHostShape,
    commandPath: string,
    rawOptions: unknown,
    effect: Effect.Effect<
        CommandResult<unknown>,
        Error | CommandUsageError,
        Requirements
    >
): Promise<void> {
    try {
        process.exitCode = await host.run(
            Effect.gen(function* () {
                const mode = yield* DeploymentMode
                const decodedOptions = yield* Schema.decodeUnknown(
                    globalOptionsSchema
                )(rawOptions).pipe(
                    Effect.mapError(
                        (error) =>
                            new CommandUsageError([
                                { path: ['options'], message: String(error) },
                            ])
                    ),
                    Effect.exit
                )

                if (Exit.isFailure(decodedOptions)) {
                    const raw = asRawOptions(rawOptions)
                    const output = createCliOutput({
                        command: commandPath,
                        options: {
                            json: raw.json === true,
                            quiet: raw.quiet === true,
                            verbose: raw.verbose === true,
                        },
                        environment: mode.report(),
                        version: CLI_VERSION,
                        color: raw.color !== false,
                    })
                    const failure = Cause.findErrorOption(
                        decodedOptions.cause
                    )
                    yield* output.failure(
                        failure._tag === 'Some'
                            ? toCliFailure(failure.value)
                            : {
                                  code: 'INVALID_OPTIONS',
                                  message: 'invalid global command options',
                              }
                    )
                    return 2
                }

                const options = decodedOptions.value
                mode.apply(modeOverrides(options))

                const output = createCliOutput({
                    command: commandPath,
                    options: {
                        json: options.json === true,
                        quiet: options.quiet === true,
                        verbose: options.verbose === true,
                    },
                    environment: mode.report(),
                    version: CLI_VERSION,
                    color: options.color !== false,
                })
                const signals = new CliSignals()

                const exit = yield* effect.pipe(
                    Effect.provideService(CliOutput, output),
                    handle(
                        (cause, correlationId) => {
                            output.defect(cause, correlationId)
                        },
                        { passThroughFailures: true }
                    ),
                    provideRequest(
                        {
                            systemActor: {
                                kind: 'system',
                                source: 'cli',
                            },
                        },
                        () => Effect.succeed(Actor.system('cli'))
                    ),
                    Effect.raceFirst(signals.interrupt),
                    Effect.exit
                )

                return yield* Effect.promise(() =>
                    outcomeOf(exit, output, signals)
                )
            })
        )
    } catch (error: unknown) {
        process.exitCode = 1
        process.stderr.write(
            'deployer: ' +
                (error instanceof Error ? error.message : String(error)) +
                '\n'
        )
    }
}

/** Build and run a Commander tree without Nest discovery or command decorators. */
export async function runTypedCommandTree(options: {
    readonly commands: readonly CliCommandNode[]
    readonly argv?: readonly string[]
    readonly version: string
    readonly host: EffectHostShape
}): Promise<void> {
    const program = new CommanderCommand()
        .name('deployer')
        .description('Deployer command line')
        .version(options.version)
        .exitOverride()

    program
        .option('--json', 'Machine-readable output on stdout')
        .option('--quiet', 'Suppress non-error output')
        .option('--verbose', 'Verbose diagnostics on stderr')
        .option('--yes', 'Skip confirmation prompts (non-interactive)')
        .option('--no-color', 'Disable ANSI colour')
        .option('--env <environment>', 'Delivery environment: production | local')
        .option(
            '--image-source <source>',
            'Artifact source: registry | local-build'
        )
        .option('--api <url>', 'BFF base URL')
        .option('--orchestrator <url>', 'Orchestrator URL')
        .option('--setup-url <url>', 'Setup UI URL')
        .option('--relay <url>', 'Relay URL')
        .option('--registry <prefix>', 'Registry prefix')
        .option('--config <dir>', 'Config/profile directory')
        .option('--correlation-id <id>', 'Correlation id for this invocation')

    for (const command of options.commands) {
        command.register(program, [], (commandPath, globalOptions, effect) =>
            runTypedEffectCommand(
                options.host,
                commandPath,
                globalOptions,
                effect
            )
        )
    }

    try {
        await program.parseAsync([...(options.argv ?? process.argv)], {
            from: 'node',
        })
        if (process.exitCode === undefined) process.exitCode = 0
    } catch (error: unknown) {
        if (isCommanderExit(error)) {
            process.exitCode =
                error.code === 'commander.helpDisplayed' ||
                error.code === 'commander.version'
                    ? 0
                    : 2
            return
        }

        process.exitCode = 1
        process.stderr.write(
            'deployer: ' +
                (error instanceof Error ? error.message : String(error)) +
                '\n'
        )
    }
}

function asRawOptions(value: unknown): RawOptions {
    return typeof value === 'object' && value !== null
        ? (value as RawOptions)
        : {}
}

function isCommanderExit(
    value: unknown
): value is { readonly code: string; readonly exitCode: number } {
    return (
        typeof value === 'object' &&
        value !== null &&
        'code' in value &&
        typeof value.code === 'string' &&
        value.code.startsWith('commander.')
    )
}

function modeOverrides(options: GlobalOptions) {
    return {
        ...(options.env === undefined ? {} : { env: options.env }),
        ...(options.imageSource === undefined
            ? {}
            : { imageSource: options.imageSource }),
        ...(options.api === undefined ? {} : { api: options.api }),
        ...(options.orchestrator === undefined
            ? {}
            : { orchestrator: options.orchestrator }),
        ...(options.setupUrl === undefined
            ? {}
            : { setupUrl: options.setupUrl }),
        ...(options.relay === undefined ? {} : { relay: options.relay }),
        ...(options.registry === undefined
            ? {}
            : { registry: options.registry }),
    }
}

async function outcomeOf(
    exit: Exit.Exit<CommandResult<unknown>, unknown>,
    output: ReturnType<typeof createCliOutput>,
    signals: CliSignals
): Promise<number> {
    if (Exit.isSuccess(exit)) {
        await Effect.runPromise(output.result(exit.value))
        return exit.value.exitCode ?? 0
    }

    const code = exitCodeForExit(exit, signals.received())
    const failure = Cause.findErrorOption(exit.cause)
    await Effect.runPromise(
        output.failure(
            failure._tag === 'Some'
                ? toCliFailure(failure.value)
                : { code: 'INTERNAL_ERROR', message: 'internal error' }
        )
    )
    return code
}
