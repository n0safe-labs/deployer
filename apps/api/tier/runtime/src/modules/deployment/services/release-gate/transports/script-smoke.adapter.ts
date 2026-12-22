import { Context, Effect, Option } from 'effect'

import { DockerEngine } from '@deployer/docker'

import type { ScriptProbeObservation } from '../release-gate.rules'

import type Docker from 'dockerode'

export type SmokeScriptRequest = {
    readonly name: string
    readonly argv: readonly string[]
    readonly containerName: string | null
    readonly swarmServiceName: string | null
    readonly timeoutMs: number
}

export type SmokeScriptAdapterShape = {
    readonly run: (
        input: SmokeScriptRequest
    ) => Effect.Effect<ScriptProbeObservation, never>
}

const SCRIPT_MANUAL_PATH =
    'Ensure the candidate container/swarm service is running on the private lane and the runtime has a working Docker engine connection; script checks execute inside the candidate via Docker exec, never on the API host.'

function unavailable(
    reason: string,
    options: {
        readonly refusalCode:
            'script_target_unavailable' | 'script_adapter_failed'
        readonly dependency?: string
        readonly manualPath?: string
    }
): ScriptProbeObservation {
    return {
        exitCode: null,
        timedOut: false,
        error: reason,
        refusalCode: options.refusalCode,
        dependency: options.dependency ?? 'DockerEngine',
        manualPath: options.manualPath ?? SCRIPT_MANUAL_PATH,
    }
}

/**
 * Live script-check adapter. It yields `DockerEngine` optionally from the
 * context so a deployment/module without Docker reports a typed refusal
 * instead of claiming success; a missing candidate or a failed exec is a
 * refusal, while a real non-zero exit code stays a failed check result.
 */
export class SmokeScriptAdapter extends Context.Service<
    SmokeScriptAdapter,
    SmokeScriptAdapterShape
>()('runtime/SmokeScriptAdapter') {
    static readonly live = class SmokeScriptAdapterImpl implements SmokeScriptAdapterShape {
        run(
            input: SmokeScriptRequest
        ): ReturnType<SmokeScriptAdapterShape['run']> {
            return Effect.gen(function* () {
                const dockerOption = yield* Effect.serviceOption(DockerEngine)
                if (Option.isNone(dockerOption)) {
                    return unavailable(
                        'DockerEngine is unavailable; cannot execute the script check inside the candidate',
                        { refusalCode: 'script_adapter_failed' }
                    )
                }
                const docker = dockerOption.value

                let containerId: string | null = input.containerName
                if (containerId === null && input.swarmServiceName !== null) {
                    const serviceName = input.swarmServiceName
                    const listed = yield* docker.containers
                        .list({
                            filters: {
                                label: [
                                    `com.docker.swarm.service.name=${serviceName}`,
                                ],
                            },
                        })
                        .pipe(
                            Effect.catch(() =>
                                Effect.succeed([] as Docker.ContainerInfo[])
                            )
                        )
                    const running = listed.find(
                        (container) => container.State === 'running'
                    )
                    containerId = running?.Id ?? null
                }
                if (containerId === null) {
                    return unavailable(
                        input.swarmServiceName !== null
                            ? `No running container found for swarm service '${input.swarmServiceName}'`
                            : 'No candidate container target was supplied for the script check',
                        { refusalCode: 'script_target_unavailable' }
                    )
                }

                const outcome = yield* docker.exec
                    .capture(containerId, [...input.argv])
                    .pipe(
                        Effect.map((result) => ({
                            kind: 'completed' as const,
                            exitCode: result.exitCode,
                            output: result.output,
                        })),
                        Effect.timeoutOrElse({
                            duration: input.timeoutMs,
                            orElse: () =>
                                Effect.succeed({
                                    kind: 'timeout' as const,
                                }),
                        })
                    )
                if (outcome.kind === 'timeout') {
                    return {
                        exitCode: null,
                        timedOut: true,
                        error: `Script check '${input.name}' timed out after ${String(input.timeoutMs)}ms`,
                    }
                }
                if (outcome.exitCode === -1) {
                    return unavailable(
                        `Docker exec failed for script check '${input.name}'${outcome.output.trim() === '' ? '' : `: ${outcome.output.slice(0, 500)}`}`,
                        { refusalCode: 'script_adapter_failed' }
                    )
                }
                return {
                    exitCode: outcome.exitCode,
                    timedOut: false,
                    error: null,
                }
            })
        }
    }
}
