import { Context, Effect } from 'effect'

import {
    RateLimitUnavailableError,
    type UnixRateLimitInput,
} from '@deployer/effect-unix'

import {
    RuntimeGovernanceGateway,
    type RuntimeGovernanceUnavailableError,
    type RuntimeQuotaEffectivePolicy,
} from './runtime-governance-gateway.service'
import {
    RUNTIME_QUOTA_DEFAULTS,
    runtimeQuotaWorkloadKey,
    type RuntimeQuotaConfig,
    type RuntimeQuotaConfigResolver,
} from './runtime-quota.service'

import type { RuntimeDomainCall } from './runtime-domain-gateway.service'
import type { RuntimeDomainGateway } from './runtime-domain-gateway.service'
import type { NodeState } from '../../node/services/node-state/node-state.service'

export type RuntimeQuotaPolicyFailureMode = 'fail_closed' | 'fallback_default'

export type RuntimeQuotaPolicySource = 'policy' | 'default' | 'default_fallback'

export type RuntimeQuotaPolicyResolution = Omit<
    RuntimeQuotaEffectivePolicy,
    'source'
> & {
    readonly source: RuntimeQuotaPolicySource
    readonly fetchedAt: number
    readonly workloadKey: string
}

export type RuntimeQuotaPolicyServiceOptions = {
    /**
     * What to do when the policy source is unavailable or this workload has no
     * synced policy yet:
     * - `fail_closed` (default): fail the request with the typed unavailable error.
     * - `fallback_default`: use RUNTIME_QUOTA_DEFAULTS and expose the source as
     *   `default_fallback` in the cached resolution so the fallback is visible.
     */
    readonly failureMode?: RuntimeQuotaPolicyFailureMode
    /** Cached policy age before it is considered stale; 0 disables expiry. */
    readonly cacheTtlMs?: number
    readonly now?: () => number
}

export type RuntimeQuotaPolicyServiceShape = {
    readonly failureMode: RuntimeQuotaPolicyFailureMode
    readonly sync: (
        call: RuntimeDomainCall
    ) => Effect.Effect<
        RuntimeQuotaPolicyResolution,
        RuntimeGovernanceUnavailableError,
        RuntimeGovernanceGateway | RuntimeDomainGateway | NodeState
    >
    /**
     * Sync only when the cache has no fresh entry for the workload. Used by
     * the per-request path where a full verified principal is available;
     * failures propagate so callers decide fail-closed or fallback via
     * failureMode.
     */
    readonly syncIfNeeded: (
        call: RuntimeDomainCall
    ) => Effect.Effect<
        RuntimeQuotaPolicyResolution | null,
        RuntimeGovernanceUnavailableError,
        RuntimeGovernanceGateway | RuntimeDomainGateway | NodeState
    >
    readonly resolveConfig: RuntimeQuotaConfigResolver
    readonly cached: (
        input: Pick<UnixRateLimitInput, 'workloadId' | 'deploymentId'>
    ) => RuntimeQuotaPolicyResolution | null
    readonly invalidate: (
        input?: Pick<UnixRateLimitInput, 'workloadId' | 'deploymentId'>
    ) => void
}

const DEFAULT_CACHE_TTL_MS = 30_000

const fallbackResolution = (
    workloadKey: string,
    fetchedAt: number
): RuntimeQuotaPolicyResolution => ({
    config: RUNTIME_QUOTA_DEFAULTS,
    source: 'default_fallback',
    policyId: null,
    scopeKind: null,
    scopeRef: null,
    revision: null,
    fetchedAt,
    workloadKey,
})

/**
 * Node-local effective quota policy cache.
 *
 * The runtime transport keeps a full WorkloadPrincipal for each request; a
 * synced policy is fetched over the node-signed domain call and cached by the
 * quota workload key. `RuntimeQuotaService` consumes it through `resolveConfig`
 * and replaces its static defaults per workload while the policy is present.
 */
export class RuntimeQuotaPolicyService extends Context.Service<
    RuntimeQuotaPolicyService,
    RuntimeQuotaPolicyServiceShape
>()('node-agent/RuntimeQuotaPolicyService') {
    static readonly live = class RuntimeQuotaPolicyServiceImpl implements RuntimeQuotaPolicyServiceShape {
        readonly failureMode: RuntimeQuotaPolicyFailureMode
        private readonly cacheTtlMs: number
        private readonly now: () => number
        private readonly cache = new Map<string, RuntimeQuotaPolicyResolution>()

        constructor(options: RuntimeQuotaPolicyServiceOptions = {}) {
            this.failureMode = options.failureMode ?? 'fail_closed'
            this.cacheTtlMs = options.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS
            this.now = options.now ?? (() => Date.now())
        }

        private fresh(entry: RuntimeQuotaPolicyResolution): boolean {
            if (this.cacheTtlMs <= 0) return true
            return this.now() - entry.fetchedAt <= this.cacheTtlMs
        }

        sync(
            call: RuntimeDomainCall
        ): ReturnType<RuntimeQuotaPolicyServiceShape['sync']> {
            return Effect.gen({ self: this }, function* () {
                const workloadKey = runtimeQuotaWorkloadKey({
                    workloadId: call.workload.workloadId,
                    deploymentId: call.workload.deploymentId,
                })
                const gateway = yield* RuntimeGovernanceGateway
                const fetched = yield* gateway.effectiveQuotaPolicy(call)
                const resolution: RuntimeQuotaPolicyResolution = {
                    ...fetched,
                    fetchedAt: this.now(),
                    workloadKey,
                }
                this.cache.set(workloadKey, resolution)
                return resolution
            }).pipe(
                Effect.catchIf(
                    () => this.failureMode === 'fallback_default',
                    () =>
                        Effect.sync(() => {
                            const workloadKey = runtimeQuotaWorkloadKey({
                                workloadId: call.workload.workloadId,
                                deploymentId: call.workload.deploymentId,
                            })
                            const resolution = fallbackResolution(
                                workloadKey,
                                this.now()
                            )
                            this.cache.set(workloadKey, resolution)
                            return resolution
                        })
                )
            )
        }

        syncIfNeeded(
            call: RuntimeDomainCall
        ): ReturnType<RuntimeQuotaPolicyServiceShape['syncIfNeeded']> {
            return Effect.gen({ self: this }, function* () {
                const workloadKey = runtimeQuotaWorkloadKey({
                    workloadId: call.workload.workloadId,
                    deploymentId: call.workload.deploymentId,
                })
                const entry = this.cache.get(workloadKey)
                if (entry !== undefined && this.fresh(entry)) {
                    return entry
                }
                return yield* this.sync(call)
            })
        }

        cached(
            input: Pick<UnixRateLimitInput, 'workloadId' | 'deploymentId'>
        ): RuntimeQuotaPolicyResolution | null {
            return (
                this.cache.get(
                    runtimeQuotaWorkloadKey({
                        workloadId: input.workloadId,
                        deploymentId: input.deploymentId,
                    })
                ) ?? null
            )
        }

        invalidate(
            input?: Pick<UnixRateLimitInput, 'workloadId' | 'deploymentId'>
        ): void {
            if (input === undefined) {
                this.cache.clear()
                return
            }
            this.cache.delete(
                runtimeQuotaWorkloadKey({
                    workloadId: input.workloadId,
                    deploymentId: input.deploymentId,
                })
            )
        }

        readonly resolveConfig: RuntimeQuotaConfigResolver = (input) => {
            return Effect.gen({ self: this }, function* () {
                const key = runtimeQuotaWorkloadKey({
                    workloadId: input.workloadId,
                    deploymentId: input.deploymentId,
                })
                const entry = this.cache.get(key)
                if (entry !== undefined && this.fresh(entry)) {
                    return entry.config
                }
                if (entry !== undefined && !this.fresh(entry)) {
                    // Stale: never silently use an old policy as if current.
                    if (this.failureMode === 'fallback_default') {
                        return RUNTIME_QUOTA_DEFAULTS
                    }
                    return yield* Effect.fail(new RateLimitUnavailableError())
                }
                if (this.failureMode === 'fallback_default') {
                    const now = this.now()
                    this.cache.set(key, fallbackResolution(key, now))
                    return RUNTIME_QUOTA_DEFAULTS
                }
                return yield* Effect.fail(new RateLimitUnavailableError())
            })
        }
    }
}

/** Adapts the policy service to RuntimeQuotaService's resolver option. */
export function runtimeQuotaConfigResolverFromPolicy(
    service: Pick<RuntimeQuotaPolicyServiceShape, 'resolveConfig'>
): RuntimeQuotaConfigResolver {
    return (input) => service.resolveConfig(input)
}

export type { RuntimeQuotaConfig }
