import { Context, Effect } from 'effect'

import type {
    PlatformHealthView,
    PlatformServiceHealth,
} from '@deployer/bff-contracts'
import type { PlatformStatus } from '@deployer/bff-contracts/modules/health'
import {
    API_SERVICE_NAMES,
    apiServiceUrl,
    type ApiServiceName,
} from '@deployer/env'
import { DEPLOYER_VERSION } from '@deployer/shared/core/utils/deployer-version/deployer-version'

/**
 * The build commit, when the build stamped one.
 *
 * Read per call from `DEPLOYER_BUILD_COMMIT ?? GIT_COMMIT`, trimmed; empty
 * becomes `null`. Never fabricated: an unstamped dev build answers `null`.
 */
export function readBuildCommit(
    env: Readonly<Record<string, string | undefined>> = process.env
): string | null {
    const raw = env.DEPLOYER_BUILD_COMMIT ?? env.GIT_COMMIT ?? null
    if (raw === null) return null
    const trimmed = raw.trim()
    return trimmed === '' ? null : trimmed
}

/**
 * The public projection of the roll-up: exactly `status`, `version`,
 * `commit`, `checkedAt`. Services (with URLs/latency/reasons), ingress,
 * engine, mode and artifacts never cross this boundary.
 */
export function toPlatformStatus(
    view: PlatformHealthView,
    version: string = DEPLOYER_VERSION,
    commit: string | null = readBuildCommit()
): PlatformStatus {
    return {
        status: view.state,
        version,
        commit,
        checkedAt: view.generatedAt,
    }
}

/**
 * Services whose absence must not fail the platform verdict.
 *
 * `node-agent` is one-per-node and only scheduled on some deployments; a stack
 * with every API service green and no agent is not degraded. It is still probed
 * and listed, with its reason, because "not scheduled" is useful information.
 */
const OPTIONAL_SERVICES: ReadonlySet<string> = new Set(['node-agent'])

/** A hung service must not hang the roll-up, or `deployer health` fails exactly when it is needed. */
const PROBE_TIMEOUT_MS = 3_000

/** How a service answers its own readiness question. */
type Probe = Readonly<{
    name: string
    healthy: boolean
    url: string
    reason?: string
    latencyMs?: number
}>

export class PlatformHealthServiceImpl {
    constructor(private readonly fetchReady: typeof fetch = globalThis.fetch) {}

    private async probe(
        name: ApiServiceName,
        fetchReady: typeof fetch
    ): Promise<Probe> {
        const url = apiServiceUrl(name)
        const started = Date.now()
        try {
            const response = await fetchReady(`${url}/health/ready`, {
                signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
            })
            const latencyMs = Date.now() - started
            if (response.ok) return { name, healthy: true, url, latencyMs }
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
                reason: error instanceof Error ? error.message : String(error),
            }
        }
    }

    /**
     * The roll-up: every service's `/health/ready`, probed in parallel.
     *
     * Never fails. An unreachable service is the ANSWER, not an exception — the
     * procedure is what an operator calls when things are broken.
     *
     * `ingress`/`engine` come from facts the edge itself can see (the public API
     * URL and the deployment mode). The lane and Docker-engine detail is owned by
     * the fleet service and needs the caller's credential; the public probe has
     * none, so those blocks are null rather than a guessed value. The authenticated
     * oRPC caller gets the same shape today; extending it from fleet facts is a
     * separate composition because a public route must keep answering when fleet
     * does not.
     */
    getHealth() {
        return Effect.promise(async (): Promise<PlatformHealthView> => {
            const results = await Promise.all(
                API_SERVICE_NAMES.map((name) =>
                    this.probe(name, this.fetchReady)
                )
            )

            const services: PlatformServiceHealth[] = results.map((result) => ({
                ...result,
                required: !OPTIONAL_SERVICES.has(result.name),
            }))
            const required = services.filter((service) => service.required)
            const reachableRequired = required.filter(
                (service) => service.latencyMs !== undefined
            )
            // An empty required set is not a clean bill of health: it means the
            // deployment has not been verified, so it is degraded, not healthy.
            const state =
                required.length === 0
                    ? 'degraded'
                    : required.every((service) => service.healthy)
                      ? 'healthy'
                      : reachableRequired.length === 0
                        ? 'unreachable'
                        : 'degraded'

            const publicUrl = process.env.NEXT_PUBLIC_API_URL ?? null
            const privateUrl = process.env.DEPLOYER_API_URL ?? null
            const ingress =
                publicUrl === null && privateUrl === null
                    ? null
                    : {
                          public: {
                              url: publicUrl,
                              edge: null,
                          },
                          private: { url: privateUrl },
                      }

            return {
                state,
                convergedAt: null,
                services,
                ingress,
                engine: null,
                mode:
                    process.env.DEPLOYER_ENV === 'local'
                        ? ('local' as const)
                        : ('production' as const),
                // The artifact catalog is a CLIENT-side fact (local images / release
                // manifest). The BFF has no resolver and must not invent references.
                artifacts: [],
                generatedAt: new Date().toISOString(),
            }
        })
    }

    /** The public projection of {@link getHealth}: four fields, nothing more. */
    getStatus() {
        return this.getHealth().pipe(
            Effect.map((view) => toPlatformStatus(view))
        )
    }
}

export type PlatformHealthServiceShape = PlatformHealthServiceImpl

/**
 * The platform roll-up, as an Effect service.
 *
 * `fetch` is a constructor argument so a spec passes a fake instead of reaching
 * the network. The `Context.Service` tag lets the oRPC controller `yield*` it;
 * the plain HTTP probe controller injects the same provider and runs it.
 */
export class PlatformHealthService extends Context.Service<
    PlatformHealthService,
    PlatformHealthServiceShape
>()('bff/PlatformHealthService') {
    static readonly live = PlatformHealthServiceImpl
}
