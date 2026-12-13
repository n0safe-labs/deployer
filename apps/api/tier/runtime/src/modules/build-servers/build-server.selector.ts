import { Context, Duration, Effect } from 'effect'

import type { DockerEngineShape } from '@deployer/docker'
import type { BuildServerConfig } from '@deployer/runtime-contracts'

import { RuntimeInvalid } from '../../core/runtime.errors'
import { registryPushConfig } from '../deployment/builders/registry-config'

import { BuildServerConfigStore } from './build-server.store'
import {
    createDisposableRemoteBuildEngine,
    type DisposableRemoteBuildEngine,
} from './remote-build-engine'

import type {
    RuntimeDatabasePort,
    RuntimeDb,
} from '../../core/database/runtime-db'

type DbRequirements = RuntimeDb | RuntimeDatabasePort

export type BuildServerDecision =
    | {
          /**
           * No remote build. `reason` is the sentence the build log carries; it
           * never says a remote was used when it was not.
           */
          readonly mode: 'local'
          readonly reason: string
          /** True when a remote was available in principle but fell back to local. */
          readonly fallback?: boolean
      }
    | {
          readonly mode: 'remote'
          readonly engine: DockerEngineShape
          /** The configured label, else the name, for the deployment log. */
          readonly serverName: string
          /**
           * Releases the concurrency slot. Idempotent, and must be run even when
           * the build fails or is interrupted.
           */
          readonly release: Effect.Effect<void>
          /** Closes the build transport after the build; run last. */
          readonly dispose: Effect.Effect<void>
      }

/**
 * FEAT-044 — where this build runs.
 *
 * ── REMOTE ELIGIBILITY IS THE CALLER'S DECISION ────────────────────────────
 * `dockerfile`, `static` and generated-Dockerfile builds ask this selector.
 * Compose and buildpack-family TOOLCHAIN builds deliberately stay local: the
 * compose path runs the `docker compose` CLI against the local daemon, and the
 * buildpack toolchain is a local binary that drives the local daemon; neither
 * has a remote implementation, and pretending otherwise would build on the
 * wrong engine.
 *
 * ── WHY A REGISTRY IS MANDATORY ────────────────────────────────────────────
 * The remote daemon's local image store is not the deploy node's. A built image
 * that is never pushed cannot be pulled by the runtime, so an enabled remote
 * server without `DEPLOYER_REGISTRY` is a refusal, not a silent local build.
 */
export type BuildServerSelectorShape = {
    /**
     * Chooses where the build runs.
     *
     * `label` names the build server a service asked for. A configured label
     * that does not match the enabled server is a refusal under
     * `fallbackPolicy: 'fail'` and a NAMED local fallback under `'local'`:
     * local is never chosen silently when a server exists and the policy says
     * fail. With no label the enabled/default server is used, exactly as
     * before.
     */
    readonly select: (options?: {
        readonly label?: string | null
    }) => Effect.Effect<
        BuildServerDecision,
        RuntimeInvalid,
        BuildServerConfigStore | DbRequirements
    >
    /** Slots currently held on this runtime process. */
    readonly inUse: () => number
}

const PING_TIMEOUT = Duration.seconds(5)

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

export class BuildServerSelector extends Context.Service<
    BuildServerSelector,
    BuildServerSelectorShape
>()('runtime/BuildServerSelector') {
    static readonly live = class BuildServerSelectorImpl implements BuildServerSelectorShape {
        private held = 0

        /** The optional transport factory is the spec seam; production builds one per build. */
        constructor(
            private readonly createTransport: (
                config: BuildServerConfig
            ) => DisposableRemoteBuildEngine = createDisposableRemoteBuildEngine
        ) {}

        inUse(): number {
            return this.held
        }

        select(options?: {
            readonly label?: string | null
        }): ReturnType<BuildServerSelectorShape['select']> {
            return Effect.gen({ self: this }, function* () {
                const store = yield* BuildServerConfigStore
                const read = yield* store.read()

                if (read.state === 'absent') {
                    return {
                        mode: 'local',
                        reason: 'No remote build server is configured; building on the local Docker engine',
                    } as const
                }
                if (read.state === 'invalid') {
                    return yield* Effect.fail(
                        new RuntimeInvalid({
                            reason: `The remote build server configuration is unreadable: ${read.reason}`,
                        })
                    )
                }

                const config = read.config
                if (!config.enabled) {
                    return {
                        mode: 'local',
                        reason: 'The remote build server is disabled; building on the local Docker engine',
                    } as const
                }

                // C05: a service may pin its build to a labelled server. A label that
                // matches neither the configured label nor its name is handled by the
                // fallback policy, never by silently using a different server.
                const requested = options?.label?.trim() ?? ''
                if (
                    requested !== '' &&
                    requested !== (config.label ?? '').trim() &&
                    requested !== config.name.trim()
                ) {
                    return yield* this.fallback(
                        config,
                        `no enabled build server is labelled '${requested}'`
                    )
                }

                const registry = registryPushConfig()
                if (registry === null) {
                    return yield* Effect.fail(
                        new RuntimeInvalid({
                            reason: `The remote build server '${config.name}' is enabled, but no image registry is configured. A remote build must be pushed so the deploy node can pull it: set DEPLOYER_REGISTRY (and a registry credential), or disable the build server.`,
                        })
                    )
                }

                if (this.held >= config.concurrency) {
                    return yield* this.fallback(
                        config,
                        config.concurrency === 1
                            ? 'the build slot is busy'
                            : `all ${String(config.concurrency)} build slots are busy`
                    )
                }

                const transport = yield* Effect.try({
                    try: () => this.createTransport(config),
                    catch: (cause) => describe(cause),
                }).pipe(Effect.catch((error) => this.fallback(config, error)))
                if ('mode' in transport) return transport

                const reachable = yield* transport.engine.ping().pipe(
                    Effect.timeout(PING_TIMEOUT),
                    Effect.catch(() => Effect.succeed(false))
                )
                if (!reachable) {
                    transport.dispose()
                    return yield* this.fallback(
                        config,
                        'the Docker daemon did not answer a ping'
                    )
                }

                const release = this.acquire(config.concurrency)
                if (release === null) {
                    transport.dispose()
                    return yield* this.fallback(
                        config,
                        'the build slots filled before this build could start'
                    )
                }
                return {
                    mode: 'remote',
                    engine: transport.engine,
                    serverName: config.label ?? config.name,
                    release,
                    dispose: Effect.sync(transport.dispose),
                } as const
            })
        }

        private acquire(limit: number): Effect.Effect<void> | null {
            if (this.held >= limit) return null
            this.held += 1
            let released = false
            return Effect.sync(() => {
                if (released) return
                released = true
                this.held = Math.max(0, this.held - 1)
            })
        }

        private fallback(
            config: BuildServerConfig,
            detail: string
        ): Effect.Effect<BuildServerDecision, RuntimeInvalid> {
            const sentence = `Remote build server '${config.name}' is unavailable: ${detail}.`
            if (config.fallbackPolicy === 'local') {
                const reason = `${sentence} Falling back to the local Docker engine because the fallback policy is 'local'.`
                return Effect.logWarning(reason).pipe(
                    Effect.as({
                        mode: 'local',
                        reason,
                        fallback: true,
                    } as const)
                )
            }
            return Effect.fail(
                new RuntimeInvalid({
                    reason: `${sentence} The fallback policy is 'fail', so the build is refused. Set it to 'local' to build on the deploy node instead.`,
                })
            )
        }
    }
}
