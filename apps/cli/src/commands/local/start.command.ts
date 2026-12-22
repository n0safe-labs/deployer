import { Injectable } from '@nestjs/common'
import { Deferred, Effect } from 'effect'
import z from 'zod/v4'

import { OrchestratorClient } from '../../local/clients/orchestrator-client'
import { readInstallState } from '../../local/install/install-state'
import { InstallerService } from '../../local/install/installer.service'
import { ComposeStack } from '../../local/lifecycle/compose-stack'
import { LifecycleService } from '../../local/lifecycle/lifecycle.service'
import { openUrl } from '../../local/open-browser'
import { Command, Option } from '../../runtime/command/effect-command'
import { DeploymentMode } from '../../runtime/config/deployment-mode'
import { CliOutput } from '../../runtime/output-errors/cli-output'
import { CommandUsageError } from '../../runtime/output-errors/errors'
import { TunnelSocketService } from '../../tunnel/tunnel-socket.service'
import { TunnelService } from '../../tunnel/tunnel.service'
import { CliCommand, globalOptions } from '../cli-command'

import type { OrchestratorStatus } from '../../local/clients/orchestrator-client'
import type { InstallPreflight } from '../../local/install/install-preflight'
import type { InstallReport } from '../../local/install/installer.service'
import type { BackupGate } from '../../local/lifecycle/backup-gate'
import type { CommandError } from '../../runtime/command/effect-command'
import type { CommandResult } from '../../runtime/output-errors/cli-output'

const startInput = z.object({
    args: z.array(z.string()).max(0),
    options: globalOptions.extend({
        build: z.boolean().default(false),
        open: z.boolean().default(true),
        wait: z.boolean().default(true),
        force: z.boolean().default(false),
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
type StartRequirements =
    LifecycleRequirements | InstallerService | InstallPreflight

type StartResult = CommandResult<OrchestratorStatus | InstallReport>

@Command({
    name: 'start',
    description:
        'Start this node (a fresh production node runs the install flow; a completed one converges, then boots the orchestrator)',
})
@Injectable()
export class StartCommand extends CliCommand<StartRequirements> {
    execute(
        args: string[],
        options: Record<string, unknown>
    ): Effect.Effect<StartResult, CommandError, StartRequirements> {
        return Effect.gen(function* () {
            const parsed = startInput.safeParse({ args, options })
            if (!parsed.success) {
                return yield* new CommandUsageError(parsed.error.issues)
            }
            const lifecycle = yield* LifecycleService
            const mode = yield* DeploymentMode
            const output = yield* CliOutput
            const orchestrator = yield* OrchestratorClient
            const build = parsed.data.options.build
            const interactive =
                !parsed.data.options.json &&
                !parsed.data.options.quiet &&
                process.stdout.isTTY

            // ── production: one install mechanism, then the old boot ────
            // A fresh, failed or in-progress node runs the installer (the same
            // service `deployer install` uses). A completed node converges the
            // full profile and then takes the existing orchestrator boot path.
            // `--check` is deliberately `deployer install --check` only, so a
            // mere validation never rewrites a completed install record.
            if (mode.environment === 'production') {
                const state = readInstallState(mode.dataPath)
                if (
                    parsed.data.options.force ||
                    state?.status !== 'completed'
                ) {
                    const installer = yield* InstallerService
                    const installed = yield* installer.install({
                        force: parsed.data.options.force,
                        wait: parsed.data.options.wait,
                        build,
                        allowExisting: true,
                        ...(mode.endpoints.setupUiUrl.length === 0
                            ? {}
                            : { setupUrl: mode.endpoints.setupUiUrl }),
                    })
                    if (installed.exitCode !== undefined) return installed
                    if (
                        parsed.data.options.wait &&
                        mode.endpoints.relayUrl !== undefined
                    ) {
                        const status = yield* orchestrator.status()
                        const setupIncomplete =
                            status?.setupState !== 'setup_done'
                        if (setupIncomplete) {
                            yield* relayFirstRun(
                                orchestrator,
                                output,
                                interactive
                            )
                        }
                    }
                    return installed
                }

                const compose = yield* ComposeStack
                yield* compose.up({
                    services: [],
                    profiles: ['all'],
                    noDeps: false,
                    ...(build ? { build: true } : {}),
                })
            }

            const result = yield* lifecycle.start({ build })

            // The first run has nothing to operate yet: the only useful next
            // step is the configurator. Scripts (`--json`, `--quiet`, a
            // non-TTY) get the URL in the result instead of a browser tab.
            const setupIncomplete = result.data.setupState !== 'setup_done'
            const setupUrl = mode.endpoints.setupUiUrl

            // Production's first run is a hosted setup: this process must keep
            // serving the reverse tunnel until the run reaches `setup_done`.
            if (setupIncomplete && mode.endpoints.relayUrl !== undefined) {
                yield* relayFirstRun(orchestrator, output, interactive)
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

    @Option({
        flags: '--no-wait',
        description:
            'Install and print the claim URL without waiting for health/dashboard',
    })
    parseNoWait(): boolean {
        return false
    }

    @Option({
        flags: '--force',
        description:
            'Re-run the install flow even when this node is already installed (secrets are kept)',
    })
    parseForce(): boolean {
        return true
    }
}

/**
 * Serve the production first-run reverse tunnel until setup finishes.
 *
 * Shared with the completed-install path so a hosted first run behaves the same
 * whether it entered through `install` or through `start`.
 */
function relayFirstRun(
    orchestrator: OrchestratorClient['Service'],
    output: CliOutput['Service'],
    interactive: boolean
): Effect.Effect<void, CommandError, TunnelService | TunnelSocketService> {
    return Effect.gen(function* () {
        const tunnel = yield* TunnelService
        const socket = yield* TunnelSocketService
        const session = yield* tunnel.open({ mode: 'first-run' })
        yield* tunnel.announce(session)
        if (!interactive) return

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
    }).pipe(Effect.withSpan('cli.start.relayFirstRun'))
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
