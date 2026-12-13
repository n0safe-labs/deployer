import { Context, Effect } from 'effect'

import { DockerEngine, platformOverlayForPrefix } from '@deployer/docker'

import {
    RegistryCredentials,
    type RegistryCredentialsRequirements,
} from '../../../runners/registry-credentials.service'
import { RunnerEnvPort } from '../../../runners/runners.ports'

/** DEPLOY-054: the release-phase commands run in a container, never in the API process. */
export type DeploymentCommandPhase = 'pre_deploy' | 'post_deploy'

export type DeploymentCommandInput = {
    readonly deploymentId: string
    readonly phase: DeploymentCommandPhase
    /** The deployment's own image: the command runs against the code being released. */
    readonly image: string
    readonly command: string
    /** The workload's network, so the command reaches the same database the app will. */
    readonly networkMode?: string | undefined
    readonly environmentVariables?: Record<string, string> | undefined
    readonly timeoutMs: number
}

export type DeploymentCommandResult = {
    /** The container's exit code, or -1 when the timeout killed it. */
    readonly exitCode: number
    readonly timedOut: boolean
    /** Captured stdout+stderr, tail-capped; the caller redacts the deployment's secrets. */
    readonly logs: string
    readonly durationMs: number
}

export type DeploymentCommandShape = {
    /**
     * Runs `command` once in a throwaway container from `image` and reports how it ended.
     *
     * The container always joins the workload's network, is always removed, and is killed when
     * the timeout fires — a hung migration must not stall the deploy until the queue lease dies.
     * A non-zero exit is a RESULT, not an error: the workflow decides what a failure means for
     * its phase, and the typed docker failures stay errors.
     */
    readonly run: (
        input: DeploymentCommandInput
    ) => Effect.Effect<
        DeploymentCommandResult,
        unknown,
        | DockerEngine
        | RunnerEnvPort
        | RegistryCredentials
        | RegistryCredentialsRequirements
    >
}

/** A command's output is bounded: a chatty migration must not write megabytes into one log row. */
const MAX_LOG_CHARS = 16_384

export class DeploymentCommand extends Context.Service<
    DeploymentCommand,
    DeploymentCommandShape
>()('runtime/DeploymentCommand') {
    static readonly live = class DeploymentCommandImpl implements DeploymentCommandShape {
        run(
            input: DeploymentCommandInput
        ): ReturnType<DeploymentCommandShape['run']> {
            return Effect.gen(function* () {
                const docker = yield* DockerEngine
                const credentials = yield* RegistryCredentials
                const env = yield* RunnerEnvPort

                const startedAt = Date.now()
                const registryAuth = yield* credentials.authForImage(
                    input.image
                )
                const created = yield* docker.containers.create({
                    Image: input.image,
                    name: `deployer-${input.phase.replace('_', '-')}-${input.deploymentId.slice(0, 8)}-${startedAt.toString(36)}`,
                    Cmd: ['/bin/sh', '-lc', input.command],
                    ...(input.environmentVariables &&
                    Object.keys(input.environmentVariables).length > 0
                        ? {
                              Env: Object.entries(
                                  input.environmentVariables
                              ).map(([key, value]) => `${key}=${value}`),
                          }
                        : {}),
                    // Deliberately NOT `deployer.managed` / `deployer.managed_reason`: this container is
                    // bookkeeping, not a workload — the orphan sweep and the redeploy cleanup must not
                    // adopt it, stop it or reap it as one.
                    Labels: {
                        'deployer.command': input.phase,
                        'deployer.deployment_id': input.deploymentId,
                    },
                    HostConfig: {
                        NetworkMode:
                            input.networkMode ??
                            platformOverlayForPrefix(
                                env.get('DEPLOYER_PREFIX')
                            ),
                        AutoRemove: false,
                    },
                    Tty: false,
                    ...(registryAuth ? { registryAuth } : {}),
                })

                const timedOut = { exitCode: -1, timedOut: true }

                const outcome = yield* Effect.gen(function* () {
                    const exit = yield* docker.containers
                        .start(created.id)
                        .pipe(
                            Effect.andThen(docker.containers.wait(created.id)),
                            Effect.map((code) => ({
                                exitCode: code,
                                timedOut: false,
                            })),
                            Effect.timeoutOrElse({
                                duration: input.timeoutMs,
                                orElse: () =>
                                    docker.containers.kill(created.id).pipe(
                                        Effect.ignore,
                                        Effect.map(() => timedOut)
                                    ),
                            })
                        )
                    const logs = yield* docker.logs
                        .read(created.id, {
                            stdout: true,
                            stderr: true,
                            tail: 500,
                        })
                        .pipe(Effect.orElseSucceed(() => ''))
                    return {
                        ...exit,
                        logs:
                            logs.length > MAX_LOG_CHARS
                                ? `… (truncated)\n${logs.slice(-MAX_LOG_CHARS)}`
                                : logs,
                        durationMs: Date.now() - startedAt,
                    }
                }).pipe(
                    // The logs are read above, so removing the container here cannot hide its output.
                    Effect.ensuring(
                        docker.containers.remove(created.id).pipe(Effect.ignore)
                    )
                )

                return outcome
            })
        }
    }
}
