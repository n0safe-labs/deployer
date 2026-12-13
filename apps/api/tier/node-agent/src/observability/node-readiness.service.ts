import { Context, Effect } from 'effect'

import { AgentStore } from '../local/agent-store/agent-store'
import { DockerEngine } from '../network/doors/docker-engine/docker-engine'
import { parseNodeDoorsSetting } from '../network/doors/doors/doors.setting'
import { NODE_DOORS_SETTING_KEY } from '../network/doors/doors/doors.types'
import { HostCommands } from '../network/host-commands.port'
import { WireguardPaths } from '../network/wireguard-paths.port'
import { WireguardDriver } from '../network/wireguard/wireguard.service'

/** The three things a node can be unable to do, each reported only when the node depends on it. */
export type ReadinessCheck = 'store' | 'docker' | 'wireguard'

export type ReadinessCheckResult = {
    readonly check: ReadinessCheck
    readonly ready: boolean
}

export type ReadinessReport = {
    readonly ready: boolean
    readonly checks: readonly ReadinessCheckResult[]
}

export type NodeReadinessShape = {
    /** Never fails: "not ready" is an answer, and the shape of the answer stays the same in every failure. */
    readonly check: () => Effect.Effect<
        ReadinessReport,
        never,
        | AgentStore
        | DockerEngine
        | WireguardDriver
        | HostCommands
        | WireguardPaths
    >
}

/** A probe is done when it answers, or when it has not answered in this long: a wedged Docker socket is not ready. */
const PROBE_TIMEOUT_MS = 2_000

/** How long one verdict stands: long enough that a 1 s poll and a scrape share it, short enough to notice a fix. */
const CACHE_MS = 2_000

/**
 * What `/health/ready` answers, from the node's actual dependencies.
 *
 * ── WHY EACH CHECK IS CONDITIONAL ────────────────────────────────────────────
 * An agent on a node with no doors does not use Docker, and one whose deployment
 * does not set `MESH_WIREGUARD_ENABLED` does not own the interface. Reporting
 * those as "down" would keep a healthy node permanently unready, so a probe is
 * only run when the node depends on it — and its absence is then a real failure.
 */
export class NodeReadiness extends Context.Service<
    NodeReadiness,
    NodeReadinessShape
>()('node-agent/NodeReadiness') {
    static readonly live = class NodeReadinessImpl implements NodeReadinessShape {
        private cached: {
            readonly at: number
            readonly report: ReadinessReport
        } | null = null
        private readonly settings: {
            readonly wireguardEnabled: boolean
            /** The clock and the window, so a spec drives staleness instead of sleeping. */
            readonly now: () => number
            readonly cacheMs: number
        }

        constructor(
            settings: Partial<{
                readonly wireguardEnabled: boolean
                readonly now: () => number
                readonly cacheMs: number
            }> = {}
        ) {
            this.settings = {
                wireguardEnabled: false,
                now: () => Date.now(),
                cacheMs: CACHE_MS,
                ...settings,
            }
        }

        check() {
            return Effect.gen({ self: this }, function* () {
                // `/health/ready` is polled forever and `/metrics` on every scrape. The probes touch the store and
                // the Docker socket, so the report is cached for a moment: the same rule the shared health controller
                // documents, applied where the I/O actually happens.
                const now = this.settings.now()
                if (
                    this.cached !== null &&
                    now - this.cached.at < this.settings.cacheMs
                ) {
                    return this.cached.report
                }

                const store = yield* AgentStore
                const checks: ReadinessCheckResult[] = [
                    {
                        check: 'store',
                        ready: yield* probe(store.ping()),
                    },
                ]

                // Docker is this agent's responsibility only once a doors plan exists: the plan is what the node was
                // told to converge, so a node whose setting is absent has nothing to fail.
                const doors = parseNodeDoorsSetting(
                    yield* store
                        .setting(NODE_DOORS_SETTING_KEY)
                        .pipe(Effect.catch(() => Effect.succeed(undefined)))
                )
                if (doors.setting !== null) {
                    const engine = yield* DockerEngine
                    checks.push({
                        check: 'docker',
                        // A reachable engine answers `false` for an image it does not have; an unreachable one fails.
                        ready: yield* probe(
                            engine
                                .imageExists('node-agent:readiness')
                                .pipe(Effect.as(true))
                        ),
                    })
                }

                if (this.settings.wireguardEnabled) {
                    const driver = yield* WireguardDriver
                    checks.push({
                        check: 'wireguard',
                        ready: yield* Effect.map(
                            driver.dump(),
                            (dump) => dump !== null
                        ),
                    })
                }

                const report: ReadinessReport = {
                    ready: checks.every((result) => result.ready),
                    checks,
                }
                this.cached = { at: now, report }
                return report
            })
        }
    }
}

/** Run a probe with a deadline; any failure — the store's, the engine's, a timeout — is "not ready". */
const probe = (
    effect: Effect.Effect<unknown, unknown>
): Effect.Effect<boolean> =>
    effect.pipe(
        Effect.timeout(PROBE_TIMEOUT_MS),
        Effect.as(true),
        Effect.catch(() => Effect.succeed(false))
    )
