import {
    Inject,
    Injectable,
    type OnModuleDestroy,
    type OnModuleInit,
} from '@nestjs/common'
import { Cause, Effect, Exit } from 'effect'
import { CommandRunner } from 'nest-commander'

import { Actor } from '@n0safe-labs/effect-core'

import { handle, provideRequest } from '@deployer/effect-orpc'
import {
    createModuleContext,
    EffectHost,
    type EffectHostShape,
} from '@deployer/nest-effect'

import {
    DeploymentMode,
    type DeploymentModeOverrides,
} from '../config/deployment-mode'
import {
    CliOutput,
    createCliOutput,
    type CommandResult,
} from '../output-errors/cli-output'
import { exitCodeForExit, toCliFailure } from '../output-errors/errors'
import { CLI_VERSION } from '../version'

import { CliSignals } from './cli-signals'

import type { CliOutputShape } from '../output-errors/cli-output'

type CommanderLike = {
    name(): string
    readonly parent: CommanderLike | null
    readonly optsWithGlobals?: () => Record<string, unknown>
}

export { Command, CommandFactory, Option, SubCommand } from 'nest-commander'

export type CommandError = unknown

/**
 * The single async boundary of a command.
 *
 * `execute` is a pure Effect program yielding `Context.Service` tags; `run`
 * reads the process-scoped `EffectHost`, runs the program, and maps its Exit to
 * `process.exitCode`. Commands never call `process.exit`.
 */
export abstract class EffectCommandRunner<
    Requirements = never,
> extends CommandRunner {
    /** Set once by `EffectCommandRuntimeBootstrap`, never by a command. */
    private static host: EffectHostShape | undefined

    static setHost(host: EffectHostShape): void {
        EffectCommandRunner.host = host
    }

    static clearHost(): void {
        EffectCommandRunner.host = undefined
    }

    /** The command body. No Promise, no async, no constructor dependencies. */
    abstract execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<CommandResult, CommandError, Requirements>

    async run(args: string[], options: Record<string, unknown>): Promise<void> {
        const host = EffectCommandRunner.host
        if (host === undefined) {
            process.exitCode = 1
            process.stderr.write(
                'deployer: EffectHost is not available; EffectCommandModule is not loaded\n'
            )
            return
        }

        try {
            const resolvedOptions = withGlobalOptions(this.command, options)
            process.exitCode = await host.run(
                Effect.gen({ self: this }, function* () {
                    const mode = yield* DeploymentMode
                    mode.apply(modeOverrides(resolvedOptions))

                    const output = createCliOutput({
                        command: this.commandPath(),
                        options: {
                            json: resolvedOptions.json === true,
                            quiet: resolvedOptions.quiet === true,
                            verbose: resolvedOptions.verbose === true,
                        },
                        environment: mode.report(),
                        version: CLI_VERSION,
                        color: resolvedOptions.color !== false,
                    })
                    const signals = new CliSignals()

                    const exit = yield* this.execute(
                        args,
                        resolvedOptions
                    ).pipe(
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
                `deployer: ${error instanceof Error ? error.message : String(error)}\n`
            )
        }
    }

    /** `deployer projects list`, derived from the Commander parent chain. */
    protected commandPath(): string {
        const names: string[] = []
        let current: CommanderLike | null = this.command
        while (current !== null) {
            const parent: CommanderLike | null = current.parent ?? null
            // The root program is named after the script (``main`` when run by
            // Bun); commands are `status`, `projects list`, never `main status`.
            if (parent !== null) {
                const name = current.name()
                if (name.length > 0) names.unshift(name)
            }
            current = parent
        }
        return names.join(' ')
    }
}

/**
 * Global flags declared on a subcommand and on its parent groups can be
 * consumed at different levels by Commander (it parses an option on the
 * nearest command that declares it). Fold the ancestor values back in so
 * `deployer config diff --json` sees `json: true` whether the leaf or a group
 * parsed it; the leaf's own mapped options win.
 */
function withGlobalOptions(
    command: CommanderLike,
    options: Record<string, unknown>
): Record<string, unknown> {
    const inherited =
        typeof command.optsWithGlobals === 'function'
            ? command.optsWithGlobals()
            : {}
    return {
        ...inherited,
        ...options,
        // `--no-color` is the one global with a Commander default (`true`);
        // an explicit false parsed by an ancestor must survive that default.
        ...(inherited.color === false || options.color === false
            ? { color: false }
            : {}),
    }
}

function modeOverrides(
    options: Record<string, unknown>
): DeploymentModeOverrides {
    return {
        ...(stringValue(options.env) === undefined
            ? {}
            : { env: stringValue(options.env) as 'production' | 'local' }),
        ...(stringValue(options.imageSource) === undefined
            ? {}
            : {
                  imageSource: stringValue(options.imageSource) as
                      'registry' | 'local-build',
              }),
        ...(stringValue(options.api) === undefined
            ? {}
            : { api: stringValue(options.api) }),
        ...(stringValue(options.orchestrator) === undefined
            ? {}
            : { orchestrator: stringValue(options.orchestrator) }),
        ...(stringValue(options.setupUrl) === undefined
            ? {}
            : { setupUrl: stringValue(options.setupUrl) }),
        ...(stringValue(options.relay) === undefined
            ? {}
            : { relay: stringValue(options.relay) }),
        ...(stringValue(options.registry) === undefined
            ? {}
            : { registry: stringValue(options.registry) }),
    }
}

function stringValue(value: unknown): string | undefined {
    return typeof value === 'string' && value.length > 0 ? value : undefined
}

async function outcomeOf(
    exit: Exit.Exit<CommandResult, CommandError>,
    output: CliOutputShape,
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

/** The only Nest-injected collaborator in the command path: the Effect runtime bridge. */
@Injectable()
export class EffectCommandRuntimeBootstrap
    implements OnModuleInit, OnModuleDestroy
{
    constructor(@Inject(EffectHost) private readonly host: EffectHostShape) {}

    onModuleInit(): void {
        EffectCommandRunner.setHost(this.host)
    }

    onModuleDestroy(): void {
        EffectCommandRunner.clearHost()
    }
}

export class EffectCommandModule extends createModuleContext({
    providers: [EffectCommandRuntimeBootstrap],
}) {}
