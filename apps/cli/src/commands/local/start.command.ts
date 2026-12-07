import { Injectable } from '@nestjs/common'
import { Deferred, Effect } from 'effect'
import z from 'zod/v4'

import { LifecycleService } from '../../local/lifecycle.service'
import { openUrl } from '../../local/open-browser'
import { OrchestratorClient } from '../../local/orchestrator-client'
import { CliOutput } from '../../runtime/cli-output'
import { DeploymentMode } from '../../runtime/deployment-mode'
import { Command, Option } from '../../runtime/effect-command'
import { CommandUsageError } from '../../runtime/errors'
import { TunnelSocketService } from '../../tunnel/tunnel-socket.service'
import { TunnelService } from '../../tunnel/tunnel.service'
import { CliCommand, globalOptions } from '../cli-command'

import type { BackupGate } from '../../local/backup-gate'
import type { ComposeStack } from '../../local/compose-stack'
import type { OrchestratorStatus } from '../../local/orchestrator-client'
import type { CommandResult } from '../../runtime/cli-output'
import type { CommandError } from '../../runtime/effect-command'

const startInput = z.object({
    args: z.array(z.string()).max(0),
    options: globalOptions.extend({
        build: z.boolean().default(false),
        open: z.boolean().default(true),
    }),
})

type LifecycleRequirements =
    | LifecycleService
    | ComposeStack
    | BackupGate
    | OrchestratorClient
    | DeploymentMode
    | CliOutput
    | TunnelService
    | TunnelSocketService
type StartRequirements = LifecycleRequirements

@Command({
    name: 'start',
    description: 'Start this node (Compose engine, then orchestrator boot)',
})
@Injectable()
export class StartCommand extends CliCommand<StartRequirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<
        CommandResult<OrchestratorStatus>,
        CommandError,
        StartRequirements
    > {
        return Effect.gen(function* () {
            const parsed = startInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const lifecycle = yield* LifecycleService
            const mode = yield* DeploymentMode
            const output = yield* CliOutput
            const orchestrator = yield* OrchestratorClient
            const result = yield* lifecycle.start({
                build: parsed.data.options.build,
            })

            // The first run has nothing to operate yet: the only useful next
            // step is the configurator. Scripts (`--json`, `--quiet`, a
            // non-TTY) get the URL in the result instead of a browser tab.
            const setupIncomplete = result.data.setupState !== 'setup_done'
            const setupUrl = mode.endpoints.setupUiUrl
            const interactive =
                !parsed.data.options.json &&
                !parsed.data.options.quiet &&
                process.stdout.isTTY

            // Production's first run is a hosted setup: this process must keep
            // serving the reverse tunnel until the run reaches `setup_done`.
            if (setupIncomplete && mode.endpoints.relayUrl !== undefined) {
                const tunnel = yield* TunnelService
                const socket = yield* TunnelSocketService
                const session = yield* tunnel.open({ mode: 'first-run' })
                yield* tunnel.announce(session)
                if (!interactive) return result

                yield* Effect.scoped(
                    Effect.gen(function* () {
                        const connection = yield* socket.connect({ session })
                        yield* Deferred.await(connection.ready)
                        yield* output.text(
                            'Tunnel connected. Open the printed link and keep this process running until setup finishes.'
                        )
                        yield* Deferred.await(connection.closed).pipe(
                            Effect.race(waitForSetupDone(orchestrator))
                        )
                        yield* connection.close
                    })
                )
                return result
            }
            if (
                setupIncomplete &&
                parsed.data.options.open &&
                interactive &&
                setupUrl.length > 0
            ) {
                const opened = yield* openUrl(setupUrl)
                yield* output.text(
                    opened
                        ? `Setup is not complete. Opened ${setupUrl}.`
                        : `Setup is not complete. Open ${setupUrl} to finish it.`
                )
            } else if (setupIncomplete && setupUrl.length > 0) {
                yield* output.text(
                    `Setup is not complete. Open ${setupUrl} to finish it.`
                )
            }

            return result
        }).pipe(Effect.withSpan('cli.start.command'))
    }

    @Option({
        flags: '--build',
        description: 'Rebuild the Compose images before starting',
    })
    parseBuild(): boolean {
        return true
    }

    @Option({
        flags: '--no-open',
        description: 'Do not open the configurator on a fresh node',
    })
    parseNoOpen(): boolean {
        return false
    }
}

function waitForSetupDone(
    orchestrator: OrchestratorClient['Service']
): Effect.Effect<void> {
    return Effect.gen(function* () {
        for (;;) {
            const status = yield* orchestrator.status()
            if (
                status !== null &&
                (status.setupState === 'setup_done' ||
                    status.phase === 'ready' ||
                    status.phase === 'running')
            ) {
                return
            }
            yield* Effect.sleep(5_000)
        }
    })
}
