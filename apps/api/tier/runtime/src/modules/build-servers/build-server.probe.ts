import { Context, Duration, Effect } from 'effect'

import type {
    BuildServerConfig,
    BuildServerProbe as BuildServerProbeResult,
} from '@deployer/runtime-contracts'

import {
    createRemoteBuildEngine,
    type RemoteBuildEngineFactory,
} from './remote-build-engine'

/**
 * FEAT-044 — one live `GET /info` against the registered daemon.
 *
 * The probe never fails: the console and the build selector both need an answer,
 * and "unreachable, because …" is the answer. A timeout is bounded so a black
 * hole cannot hold a settings read or a build selection open.
 */

const PROBE_TIMEOUT = Duration.seconds(15)

const describe = (cause: unknown): string => {
    if (typeof cause === 'object' && cause !== null && 'reason' in cause) {
        const reason = (cause as { reason?: unknown }).reason
        if (typeof reason === 'string' && reason.length > 0) return reason
    }
    if (cause instanceof Error) {
        return cause.message.length > 0 ? cause.message : cause.name
    }
    return String(cause)
}

const textOf = (value: unknown): string | null =>
    typeof value === 'string' && value.length > 0 ? value : null

const countOf = (value: unknown): number | null =>
    typeof value === 'number' && Number.isFinite(value) && value >= 0
        ? Math.floor(value)
        : null

export type BuildServerProbeShape = {
    readonly probe: (
        config: BuildServerConfig
    ) => Effect.Effect<BuildServerProbeResult>
}

export class BuildServerProbe extends Context.Service<
    BuildServerProbe,
    BuildServerProbeShape
>()('runtime/BuildServerProbe') {
    static readonly live = class BuildServerProbeImpl implements BuildServerProbeShape {
        constructor(
            private readonly createEngine: RemoteBuildEngineFactory = createRemoteBuildEngine
        ) {}

        probe(
            config: BuildServerConfig
        ): Effect.Effect<BuildServerProbeResult> {
            return Effect.gen({ self: this }, function* () {
                const engine = yield* Effect.try({
                    try: () => this.createEngine(config),
                    catch: (cause) => describe(cause),
                }).pipe(
                    Effect.catch((error) =>
                        Effect.succeed({ connectError: error } as const)
                    )
                )
                if ('connectError' in engine) {
                    return {
                        reachable: false,
                        serverVersion: null,
                        os: null,
                        arch: null,
                        containers: null,
                        images: null,
                        error: engine.connectError,
                    }
                }

                const info = yield* engine.info().pipe(
                    Effect.timeout(PROBE_TIMEOUT),
                    Effect.map((value) => ({ ok: true, value }) as const),
                    Effect.catch((cause) =>
                        Effect.succeed({
                            ok: false,
                            error: describe(cause),
                        } as const)
                    )
                )
                if (!info.ok) {
                    return {
                        reachable: false,
                        serverVersion: null,
                        os: null,
                        arch: null,
                        containers: null,
                        images: null,
                        error: info.error,
                    }
                }

                return {
                    reachable: true,
                    serverVersion: textOf(info.value.ServerVersion),
                    os: textOf(info.value.OperatingSystem),
                    arch: textOf(info.value.Architecture),
                    containers: countOf(info.value.Containers),
                    images: countOf(info.value.Images),
                    error: null,
                }
            })
        }
    }
}
