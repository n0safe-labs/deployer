import { Context, Duration, Effect } from 'effect'

import type {
    BuildServerConfig,
    BuildServerProbe as BuildServerProbeResult,
} from '@deployer/runtime-contracts'

import { buildServerEngineKey } from './remote-build-engine'
import {
    RemoteBuildEngineCache,
    type RemoteBuildEngineCacheShape,
} from './remote-build-engine-cache'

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
        config: BuildServerConfig,
        options?: { readonly fresh?: boolean }
    ) => Effect.Effect<BuildServerProbeResult, never, RemoteBuildEngineCache>
}

/** A burst of status reads must not hammer the daemon; Test connection bypasses this. */
const RESULT_CACHE_MS = 5_000

export class BuildServerProbe extends Context.Service<
    BuildServerProbe,
    BuildServerProbeShape
>()('runtime/BuildServerProbe') {
    static readonly live = class BuildServerProbeImpl implements BuildServerProbeShape {
        private last: {
            readonly key: string
            readonly at: number
            readonly result: BuildServerProbeResult
        } | null = null

        /**
         * The optional cache is the spec seam. Production uses the Effect tag
         * below, so the module owns one transport cache shared with the build
         * selector.
         */
        constructor(private readonly cache?: RemoteBuildEngineCacheShape) {}

        probe(
            config: BuildServerConfig,
            options?: { readonly fresh?: boolean }
        ): ReturnType<BuildServerProbeShape['probe']> {
            return Effect.gen({ self: this }, function* () {
                const key = buildServerEngineKey(config)
                const now = Date.now()
                if (
                    options?.fresh !== true &&
                    this.last?.key === key &&
                    now - this.last.at < RESULT_CACHE_MS
                ) {
                    return this.last.result
                }

                const cache = this.cache ?? (yield* RemoteBuildEngineCache)
                const engine = yield* Effect.try({
                    try: () => cache.get(config),
                    catch: (cause) => describe(cause),
                }).pipe(
                    Effect.catch((error) =>
                        Effect.succeed({ connectError: error } as const)
                    )
                )
                if ('connectError' in engine) {
                    const result = {
                        reachable: false,
                        serverVersion: null,
                        os: null,
                        arch: null,
                        containers: null,
                        images: null,
                        error: engine.connectError,
                    } as const
                    this.last = { key, at: now, result }
                    return result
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
                const result = info.ok
                    ? {
                          reachable: true,
                          serverVersion: textOf(info.value.ServerVersion),
                          os: textOf(info.value.OperatingSystem),
                          arch: textOf(info.value.Architecture),
                          containers: countOf(info.value.Containers),
                          images: countOf(info.value.Images),
                          error: null,
                      }
                    : {
                          reachable: false,
                          serverVersion: null,
                          os: null,
                          arch: null,
                          containers: null,
                          images: null,
                          error: info.error,
                      }
                this.last = { key, at: now, result }
                return result
            })
        }
    }
}
