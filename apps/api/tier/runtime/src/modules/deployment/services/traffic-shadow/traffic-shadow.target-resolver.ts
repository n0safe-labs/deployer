import { Context, Effect, Option } from 'effect'

import { DockerEngine } from '@deployer/docker'
import type { ReleaseGateCandidateTarget } from '@deployer/runtime-contracts/modules/deployment/release-gate'

import type { TrafficShadowRefusalCode } from './traffic-shadow.errors'
import { resolveShadowBackendUrl } from './traffic-shadow.rules'

export type TrafficShadowTargetResolution =
    | {
          readonly available: true
          readonly backendUrl: string
          readonly targetKind: 'url' | 'host' | 'container' | 'swarm_service'
          readonly targetName: string
      }
    | {
          readonly available: false
          readonly code: TrafficShadowRefusalCode
          readonly reason: string
          readonly dependency: string
          readonly manualPath: string
      }

export type TrafficShadowTargetResolverShape = {
    readonly resolve: (input: {
        readonly candidate: ReleaseGateCandidateTarget
    }) => Effect.Effect<TrafficShadowTargetResolution, never>
}

const SHADOW_TARGET_MANUAL_PATH =
    'Ensure the shadow candidate container or Swarm service is running on the private lane and has a configured port, or configure an explicit http(s) candidate URL.'

function unavailable(
    code: TrafficShadowRefusalCode,
    reason: string,
    dependency: string,
    manualPath: string = SHADOW_TARGET_MANUAL_PATH
): TrafficShadowTargetResolution {
    return { available: false, code, reason, dependency, manualPath }
}

/**
 * Live shadow-target resolver: URL/host candidates resolve purely; Docker
 * container / Swarm service candidates are inspected through `DockerEngine`.
 * A missing engine or missing resource is a typed refusal, never a pretendable
 * available backend.
 */
export class TrafficShadowTargetResolver extends Context.Service<
    TrafficShadowTargetResolver,
    TrafficShadowTargetResolverShape
>()('runtime/TrafficShadowTargetResolver') {
    static readonly live = class TrafficShadowTargetResolverImpl implements TrafficShadowTargetResolverShape {
        resolve(
            input: Parameters<TrafficShadowTargetResolverShape['resolve']>[0]
        ): ReturnType<TrafficShadowTargetResolverShape['resolve']> {
            return Effect.gen(function* () {
                const { candidate } = input
                if (
                    candidate.url !== undefined ||
                    candidate.host !== undefined
                ) {
                    const resolved = resolveShadowBackendUrl(candidate)
                    if (!resolved.ok) {
                        return unavailable(
                            resolved.code,
                            resolved.reason,
                            candidate.url !== undefined
                                ? 'candidate.url'
                                : 'candidate.host'
                        )
                    }
                    return {
                        available: true,
                        backendUrl: resolved.url,
                        targetKind:
                            candidate.url !== undefined ? 'url' : 'host',
                        targetName:
                            candidate.url ?? candidate.host ?? 'unknown',
                    } satisfies TrafficShadowTargetResolution
                }

                if (candidate.containerName !== undefined) {
                    const port = candidate.port
                    if (port === undefined) {
                        return unavailable(
                            'shadow_target_invalid',
                            `Shadow candidate container '${candidate.containerName}' needs a port so the ingress can address it`,
                            `docker container '${candidate.containerName}'`
                        )
                    }
                    const dockerOption =
                        yield* Effect.serviceOption(DockerEngine)
                    if (Option.isNone(dockerOption)) {
                        return unavailable(
                            'shadow_target_unavailable',
                            'DockerEngine is unavailable; cannot verify the shadow candidate container',
                            'DockerEngine'
                        )
                    }
                    const inspected = yield* dockerOption.value.containers
                        .inspect(candidate.containerName)
                        .pipe(
                            Effect.map((info) => ({
                                ok: true as const,
                                running: info.State?.Running ?? true,
                            })),
                            Effect.catch((error) =>
                                Effect.succeed({
                                    ok: false as const,
                                    reason:
                                        error instanceof Error
                                            ? error.message
                                            : String(error),
                                })
                            )
                        )
                    if (!inspected.ok) {
                        return unavailable(
                            'shadow_target_unavailable',
                            `Shadow candidate container '${candidate.containerName}' is unavailable: ${inspected.reason}`,
                            `docker container '${candidate.containerName}'`
                        )
                    }
                    if (!inspected.running) {
                        return unavailable(
                            'shadow_target_unavailable',
                            `Shadow candidate container '${candidate.containerName}' is not running`,
                            `docker container '${candidate.containerName}'`
                        )
                    }
                    return {
                        available: true,
                        backendUrl: `http://${candidate.containerName}:${String(port)}`,
                        targetKind: 'container',
                        targetName: candidate.containerName,
                    } satisfies TrafficShadowTargetResolution
                }

                if (candidate.swarmServiceName !== undefined) {
                    const port = candidate.port
                    if (port === undefined) {
                        return unavailable(
                            'shadow_target_invalid',
                            `Shadow candidate swarm service '${candidate.swarmServiceName}' needs a port so the ingress can address it`,
                            `swarm service '${candidate.swarmServiceName}'`
                        )
                    }
                    const dockerOption =
                        yield* Effect.serviceOption(DockerEngine)
                    if (Option.isNone(dockerOption)) {
                        return unavailable(
                            'shadow_target_unavailable',
                            'DockerEngine is unavailable; cannot verify the shadow candidate swarm service',
                            'DockerEngine'
                        )
                    }
                    const inspected = yield* dockerOption.value.swarmServices
                        .inspect(candidate.swarmServiceName)
                        .pipe(
                            Effect.as({ ok: true as const }),
                            Effect.catch((error) =>
                                Effect.succeed({
                                    ok: false as const,
                                    reason:
                                        error instanceof Error
                                            ? error.message
                                            : String(error),
                                })
                            )
                        )
                    if (!inspected.ok) {
                        return unavailable(
                            'shadow_target_unavailable',
                            `Shadow candidate swarm service '${candidate.swarmServiceName}' is unavailable: ${inspected.reason}`,
                            `swarm service '${candidate.swarmServiceName}'`
                        )
                    }
                    return {
                        available: true,
                        backendUrl: `http://${candidate.swarmServiceName}:${String(port)}`,
                        targetKind: 'swarm_service',
                        targetName: candidate.swarmServiceName,
                    } satisfies TrafficShadowTargetResolution
                }

                return unavailable(
                    'shadow_target_unsupported',
                    'The shadow candidate names no supported target (url, host, containerName or swarmServiceName)',
                    'shadow candidate target'
                )
            })
        }
    }
}
