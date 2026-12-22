import { Context, Effect } from 'effect'

import {
    RateLimitUnavailableError,
    type UnixRateLimitInput,
} from '@deployer/effect-unix'
import {
    RUNTIME_USAGE_QUOTA_DEFAULTS,
    type RuntimeQuotaSummary,
} from '@deployer/runtime-app-contracts'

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
    /**
     * Whether remote policy sync may reach the app. False means the gate is
     * disabled: no network call is made and callers honestly fall back to
     * `runtime_defaults`.
     */
    readonly syncEnabled?: boolean
}

/**
 * Shared remote-policy gate: disabled when explicitly false, or in test with
 * no runtime origin configured. Matches `RuntimeContextBuilder`.
 */
export function remoteQuotaPolicySyncEnabled(): boolean {
    // eslint-disable-next-line turbo/no-undeclared-env-vars -- runtime policy remote gate
    const flag = process.env.NODE_AGENT_RUNTIME_POLICY_REMOTE
    if (flag === 'true') return true
    if (flag === 'false') return false
    return (
        // eslint-disable-next-line turbo/no-undeclared-env-vars -- runtime origin input
        (process.env.DEPLOYER_APP_ORIGIN_RUNTIME ?? '') !== '' ||
        process.env.NODE_ENV !== 'test'
    )
}

export type RuntimeQuotaPolicyServiceShape = {
    readonly failureMode: RuntimeQuotaPolicyFailureMode
    readonly syncEnabled: boolean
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

const defaultResolution = (
    workloadKey: string,
    fetchedAt: number
): RuntimeQuotaPolicyResolution => ({
    config: RUNTIME_QUOTA_DEFAULTS,
    source: 'default',
    policyId: null,
    scopeKind: null,
    scopeRef: null,
    revision: null,
    fetchedAt,
    workloadKey,
})

/** Honest `runtime_defaults` summary used when no policy may be resolved. */
export function runtimeDefaultsQuotaSummary(): RuntimeQuotaSummary {
    return { ...RUNTIME_USAGE_QUOTA_DEFAULTS }
}

/**
 * Map a resolved quota policy to the public summary. `default_fallback` is a
 * failed lookup under fallback mode and returns null so callers fail or omit
 * instead of passing it off as honest defaults.
 */
export function runtimeQuotaSummaryFromResolution(
    resolution: RuntimeQuotaPolicyResolution
): RuntimeQuotaSummary | null {
    if (resolution.source === 'default_fallback') return null
    const limits = {
        requestWindowMs: resolution.config.requestWindowMs,
        requestMax: resolution.config.requestMax,
        mutationWindowMs: resolution.config.mutationWindowMs,
        mutationMax: resolution.config.mutationMax,
        maxConcurrency: resolution.config.maxConcurrency,
        maxStreams: resolution.config.maxStreams,
    }
    if (resolution.source === 'default') {
        return { source: 'runtime_defaults', ...limits }
    }
    const fetchedAt = new Date(resolution.fetchedAt)
    return {
        source: 'runtime_policy',
        ...limits,
        policyId: resolution.policyId,
        scopeKind: resolution.scopeKind,
        scopeRef: resolution.scopeRef,
        revision: resolution.revision,
        ...(Number.isFinite(resolution.fetchedAt)
            ? { fetchedAt: fetchedAt.toISOString() }
            : {}),
    }
}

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
        readonly syncEnabled: boolean
        private readonly cacheTtlMs: number
        private readonly now: () => number
        private readonly cache = new Map<string, RuntimeQuotaPolicyResolution>()

        constructor(options: RuntimeQuotaPolicyServiceOptions = {}) {
            this.failureMode = options.failureMode ?? 'fail_closed'
            this.syncEnabled = options.syncEnabled ?? true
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
            if (!this.syncEnabled) {
                return Effect.sync(() => {
                    const workloadKey = runtimeQuotaWorkloadKey({
                        workloadId: call.workload.workloadId,
                        deploymentId: call.workload.deploymentId,
                    })
                    const resolution = defaultResolution(
                        workloadKey,
                        this.now()
                    )
                    this.cache.set(workloadKey, resolution)
                    return resolution
                })
            }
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
            if (!this.syncEnabled) return Effect.succeed(null)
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
            if (!this.syncEnabled) {
                return Effect.succeed(RUNTIME_QUOTA_DEFAULTS)
            }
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

/** Services the quota-policy resolver reads from the ambient app context. */
export type RuntimeQuotaPolicyContext =
    RuntimeGovernanceGateway | RuntimeDomainGateway | NodeState

/**
 * Run a quota-policy resolution against the ambient Effect context. Keeps
 * best-effort identity introspection from advertising gateway/state tags.
 */
export function provideRuntimeQuotaPolicyContext<A, E>(
    effect: Effect.Effect<A, E, RuntimeQuotaPolicyContext>
): Effect.Effect<A, E> {
    return Effect.contextWith((context) =>
        Effect.provide(
            effect,
            context as Context.Context<RuntimeQuotaPolicyContext>
        )
    )
}
