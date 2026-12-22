import { Injectable } from '@nestjs/common'
import { Deferred, Effect } from 'effect'
import z from 'zod/v4'

import { Command } from '../../runtime/command/effect-command'
import { DeploymentMode } from '../../runtime/config/deployment-mode'
import { CliOutput } from '../../runtime/output-errors/cli-output'
import { CommandUsageError } from '../../runtime/output-errors/errors'
import { LocalSessionBridge } from '../../session/local-session-bridge'
import { TunnelSocketService } from '../../tunnel/tunnel-socket.service'
import { TunnelService } from '../../tunnel/tunnel.service'
import { CliCommand, globalOptions } from '../cli-command'

import type { CommandError } from '../../runtime/command/effect-command'
import type { CommandResult } from '../../runtime/output-errors/cli-output'

const configureInput = z.object({
    args: z.array(z.string()).max(0),
    options: globalOptions,
})

type ConfigureRequirements =
    | LocalSessionBridge
    | TunnelService
    | TunnelSocketService
    | DeploymentMode
    | CliOutput

@Command({
    name: 'configure',
    description: 'Open the setup configurator through the CLI bridge or tunnel',
})
@Injectable()
export class ConfigureCommand extends CliCommand<ConfigureRequirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<never>,
        CommandError,
        ConfigureRequirements
    > {
        return Effect.gen(function* () {
            const parsed = configureInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const mode = yield* DeploymentMode
            const output = yield* CliOutput

            // Hosted setup: the relay carries the browser's oRPC calls to the
            // tunnel this process serves. The pairing fragment is printed once
            // and never written to a log or a file.
            if (mode.endpoints.relayUrl !== undefined) {
                const tunnel = yield* TunnelService
                const socket = yield* TunnelSocketService
                const session = yield* tunnel.open({ mode: 'configure' })
                yield* tunnel.announce(session)

                yield* Effect.scoped(
                    Effect.gen(function* () {
                        const connection = yield* socket.connect({ session })
                        yield* Deferred.await(connection.ready)
                        yield* output.text(
                            'Tunnel connected. Open the printed link and keep this process running.'
                        )
                        const closed = yield* Deferred.await(connection.closed)
                        yield* output.text(
                            closed.terminal
                                ? `Setup transport closed: ${closed.reason}`
                                : `Transport disconnected: ${closed.reason}`
                        )
                    })
                )
                return { data: undefined as never, human: '' }
            }

            const bridge = yield* LocalSessionBridge
            const started = yield* bridge.start()
            yield* output.text(
                `Setup bridge listening on ${started.url}.\n` +
                    `Open the setup UI (the local setup container) and keep this process running.\n` +
                    `Press Ctrl-C to close the bridge.`
            )
            yield* Effect.never.pipe(
                Effect.ensuring(bridge.stop())
            ) as Effect.Effect<void>
            return { data: undefined as never, human: '' }
        }).pipe(Effect.withSpan('cli.configure.command'))
    }
}
