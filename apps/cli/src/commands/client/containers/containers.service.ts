import { Context, Effect, Fiber } from 'effect'

import type { ContainerTerminalEvent } from '@deployer/bff-contracts'

import { BffClient } from '../../../client/bff-client'
import { forEachStream, type StreamSource } from '../../../client/streams'
import { CliError } from '../../../runtime/output-errors/errors'

import type { CredentialStore } from '../../../client/credential-store'
import type { CommandError } from '../../../runtime/command/effect-command'
import type { CommandResult } from '../../../runtime/output-errors/cli-output'

export type ContainerExecOptions = {
    readonly containerId: string
    readonly command: readonly string[]
    readonly shell?: 'bash' | 'sh' | 'zsh' | 'ash'
    readonly user?: string
    readonly workingDir?: string
}

export type ContainerExecView = {
    readonly containerId: string
    readonly sessionId: string
    readonly command: readonly string[]
    readonly output: string
}

export type ContainersCommandServiceShape = {
    readonly exec: (
        options: ContainerExecOptions
    ) => Effect.Effect<
        CommandResult<ContainerExecView>,
        CommandError,
        BffClient | CredentialStore
    >
}

class ContainersCommandServiceImpl implements ContainersCommandServiceShape {
    exec(
        options: ContainerExecOptions
    ): ReturnType<ContainersCommandServiceShape['exec']> {
        return Effect.gen(function* () {
            const bff = yield* BffClient
            const { client } = yield* bff.connect()
            const session = yield* client.containers.terminalOpen({
                containerId: options.containerId,
                shell: options.shell ?? 'sh',
                ...(options.user === undefined ? {} : { user: options.user }),
                ...(options.workingDir === undefined
                    ? {}
                    : { workingDir: options.workingDir }),
            })

            // The terminal contract has no exit-status event. Running the argv
            // through the shell and then `exit` completes the stream; the CLI
            // reports success on completion rather than inventing a remote code.
            const commandLine = options.command.map(quoteShellArg).join(' ')
            const chunks: string[] = []
            const errors: string[] = []

            return yield* Effect.gen(function* () {
                const stream = (yield* client.containers.terminalStream({
                    query: { sessionId: session.sessionId },
                })) as StreamSource<ContainerTerminalEvent>
                const consumer = yield* Effect.forkChild(
                    forEachStream(stream, (event) => {
                        if (event.type === 'output') {
                            chunks.push(event.data)
                        } else if (event.type === 'error') {
                            errors.push(event.data)
                        }
                        return true
                    })
                )
                yield* client.containers.terminalInput({
                    sessionId: session.sessionId,
                    input: `${commandLine}\nexit\n`,
                })
                yield* Fiber.join(consumer)
                if (errors.length > 0) {
                    return yield* new CliError({
                        code: 'CONTAINER_EXEC_FAILED',
                        exitCode: 1,
                        reason: 'The container terminal session reported an error.',
                        details: { errors },
                    })
                }
                const output = chunks.join('')
                return {
                    data: {
                        containerId: options.containerId,
                        sessionId: session.sessionId,
                        command: options.command,
                        output,
                    },
                    human:
                        output.trimEnd().length > 0
                            ? output.trimEnd()
                            : 'Command finished with no output.',
                }
            }).pipe(
                Effect.ensuring(
                    client.containers
                        .terminalClose({ sessionId: session.sessionId })
                        .pipe(Effect.ignore)
                )
            )
        }).pipe(Effect.withSpan('cli.containers.exec'))
    }
}

/** POSIX single-quote: the argv element is data, never shell syntax. */
export function quoteShellArg(value: string): string {
    return `'${value.replace(/'/g, `'"'"'`)}'`
}

export class ContainersCommandService extends Context.Service<
    ContainersCommandService,
    ContainersCommandServiceShape
>()('cli/commands/ContainersCommandService') {
    static readonly live = ContainersCommandServiceImpl
}
