import { Context, Effect } from 'effect'

import {
    API_SERVICE_NAMES,
    apiServiceUrl,
    type ApiServiceName,
} from '@deployer/env'

import type { PlatformHealth, ServiceHealth } from '../platform-health.schema'

export type PlatformHealthServiceShape = {
    /** The roll-up: every service's `/health/ready`, probed in parallel. Never fails: an unreachable service is the answer. */
    readonly getHealth: () => Effect.Effect<PlatformHealth>
}

/**
 * The platform health roll-up.
 *
 * ── THIS IS THE BFF DOING ITS JOB, NOT PROXYING ─────────────────────────────
 * No service exposes "platform health". Each exposes its OWN `/health/ready`, which
 * answers a local question ("are my dependencies usable?"). The question an OPERATOR
 * has is different — "is the platform fine?" — and it is a join across every service
 * plus a verdict. That join is exactly the front-facing composition the BFF owns,
 * and it is why `deployer status` reads one endpoint here instead of fanning out
 * itself.
 *
 * ── WHY IT PROBES READINESS, NOT JUST REACHABILITY ──────────────────────────
 * A service that is up but not ready is the failure this service exists to surface: a
 * TCP connect would call it healthy and the operator would see a green dashboard
 * while requests fail. `/health/ready` is the 503-until-ready gate the shared server
 * binds (preflight), so probing it is probing the real answer.
 */
export class PlatformHealthService extends Context.Service<
    PlatformHealthService,
    PlatformHealthServiceShape
>()('bff/PlatformHealthService') {
    /** The platform's `fetch` is a constructor argument; a spec passes a fake. */
    static readonly live = class PlatformHealthServiceImpl implements PlatformHealthServiceShape {
        constructor(
            private readonly fetchReady: typeof fetch = globalThis.fetch
        ) {}

        private async probe(name: ApiServiceName): Promise<ServiceHealth> {
            const url = apiServiceUrl(name)
            const started = Date.now()

            try {
                const response = await this.fetchReady(`${url}/health/ready`, {
                    // Bounded: a hung service must not hang the roll-up, or `deployer status`
                    // would be unusable in exactly the situation it is needed.
                    signal: AbortSignal.timeout(3_000),
                })
                const latencyMs = Date.now() - started

                if (response.ok) {
                    return { name, healthy: true, url, latencyMs }
                }
                return {
                    name,
                    healthy: false,
                    url,
                    latencyMs,
                    reason:
                        response.status === 503
                            ? 'not ready (starting or a dependency is down)'
                            : `HTTP ${String(response.status)}`,
                }
            } catch (error: unknown) {
                return {
                    name,
                    healthy: false,
                    url,
                    reason:
                        error instanceof Error ? error.message : String(error),
                }
            }
        }

        getHealth(): Effect.Effect<PlatformHealth> {
            return Effect.promise(async () => {
                const results = await Promise.all(
                    API_SERVICE_NAMES.map((name) => this.probe(name))
                )

                // Three states, not a boolean — see `platformHealthSchema`. `latencyMs` is what
                // tells "did not answer" apart from "answered with a failure": only a response
                // sets it.
                const reachable = results.filter(
                    (result) => result.latencyMs !== undefined
                )
                // The verdict ignores the optional services: an agent this
                // deployment never scheduled is not a platform fault.
                const required = results.filter(
                    (result) => !OPTIONAL_SERVICES.has(result.name)
                )
                const state = required.every((result) => result.healthy)
                    ? 'healthy'
                    : reachable.length === 0
                      ? 'unreachable'
                      : 'degraded'

                return {
                    state,
                    services: results,
                    checkedAt: new Date().toISOString(),
                }
            })
        }
    }
}

/**
 * Services whose absence must not fail the platform verdict.
 *
 * `node-agent` is one-per-node and scheduled per deployment: the compose dev
 * profile has no agent at all, and the agent brings up the mesh address the swarm
 * binds in prod. Probing it is still useful (it is listed, with its reason), but a
 * deployment that does not run one is not a degraded platform — treating it as one
 * made the wizard's handover report failure on a stack where every API service was
 * green.
 */
const OPTIONAL_SERVICES: ReadonlySet<string> = new Set(['node-agent'])
