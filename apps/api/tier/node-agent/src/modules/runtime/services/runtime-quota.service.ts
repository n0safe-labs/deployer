import { randomUUID } from 'node:crypto'

import { Context, Effect } from 'effect'

import {
    LocalSlidingWindowStore,
    type RateLimitDecision,
} from '@deployer/rate-limit'
import {
    RateLimitUnavailableError,
    type UnixRateLimitDecision,
    type UnixRateLimitInput,
    type UnixRateLimitReleaseInput,
    type UnixRateLimiterShape,
} from '@deployer/effect-unix'

import type { RuntimeGovernanceStoreShape } from '../../../local/runtime-audit-store/runtime-audit-store'

export type RuntimeQuotaConfig = {
    /** Sliding request rate window, in ms. */
    readonly requestWindowMs: number
    /** Maximum requests per workload in the request window. */
    readonly requestMax: number
    /** Fixed mutation budget window, in ms. */
    readonly mutationWindowMs: number
    /** Maximum mutating requests per workload in the mutation window. */
    readonly mutationMax: number
    /** Maximum concurrent non-stream requests per workload. */
    readonly maxConcurrency: number
    /** Maximum concurrent stream requests per workload. */
    readonly maxStreams: number
    /** Retry hint for a refused concurrency/stream slot, in ms. */
    readonly leaseRetryAfterMs: number
}

export const RUNTIME_QUOTA_DEFAULTS: RuntimeQuotaConfig = {
    requestWindowMs: 60_000,
    requestMax: 120,
    mutationWindowMs: 60_000,
    mutationMax: 30,
    maxConcurrency: 8,
    maxStreams: 2,
    leaseRetryAfterMs: 1_000,
}

export type RuntimeQuotaOptions = {
    readonly config?: Partial<RuntimeQuotaConfig>
    /** Clock in epoch ms; injectable for deterministic window tests. */
    readonly now?: () => number
}

export type RuntimeQuotaServiceShape = UnixRateLimiterShape & {
    readonly release: (
        input: UnixRateLimitReleaseInput
    ) => Effect.Effect<void, RateLimitUnavailableError>
}

/**
 * The quota key derives only from the verified workload principal:
 * workload id + deployment id. No token, header, body, query or client IP can
 * enter the key or any quota row.
 */
export function runtimeQuotaWorkloadKey(
    input: Pick<UnixRateLimitInput, 'workloadId' | 'deploymentId'>
): string {
    return JSON.stringify([input.workloadId, input.deploymentId])
}

function assertQuotaConfig(config: RuntimeQuotaConfig): void {
    const positive = [
        ['requestWindowMs', config.requestWindowMs],
        ['requestMax', config.requestMax],
        ['mutationWindowMs', config.mutationWindowMs],
        ['mutationMax', config.mutationMax],
        ['maxConcurrency', config.maxConcurrency],
        ['maxStreams', config.maxStreams],
    ] as const
    for (const [name, value] of positive) {
        if (!Number.isSafeInteger(value) || value < 1) {
            throw new RangeError(
                `RuntimeQuotaService: ${name} must be a positive safe integer, got ${String(value)}.`
            )
        }
    }
    if (
        !Number.isSafeInteger(config.leaseRetryAfterMs) ||
        config.leaseRetryAfterMs < 0
    ) {
        throw new RangeError(
            `RuntimeQuotaService: leaseRetryAfterMs must be a non-negative safe integer, got ${String(config.leaseRetryAfterMs)}.`
        )
    }
}

const unavailable = () => new RateLimitUnavailableError()

/**
 * Per-workload governance quota service.
 *
 * Request rate windows use `@deployer/rate-limit` (in-process sliding window);
 * mutation budgets and concurrency/stream leases are persisted in the same
 * node-local SQLite store as the audit chain, so mutation budget rows survive
 * a reopen. Acquire/refuse is one SQLite transaction: a refused mutation does
 * not consume budget and a refused lease does not leak a budget row. Every
 * store failure is a typed `RateLimitUnavailableError` (fail-closed; never
 * allow).
 */
export class RuntimeQuotaServiceImpl implements RuntimeQuotaServiceShape {
    private readonly config: RuntimeQuotaConfig
    private readonly now: () => number
    private readonly requestLimiter: LocalSlidingWindowStore

    constructor(
        private readonly store: Pick<
            RuntimeGovernanceStoreShape,
            'acquireQuota' | 'releaseQuotaLease'
        >,
        options: RuntimeQuotaOptions = {}
    ) {
        this.config = { ...RUNTIME_QUOTA_DEFAULTS, ...options.config }
        assertQuotaConfig(this.config)
        this.now = options.now ?? (() => Date.now())
        this.requestLimiter = new LocalSlidingWindowStore({
            windowMs: this.config.requestWindowMs,
            max: this.config.requestMax,
            now: this.now,
        })
    }

    check(
        input: UnixRateLimitInput
    ): Effect.Effect<UnixRateLimitDecision, RateLimitUnavailableError> {
        return Effect.gen({ self: this }, function* () {
            const now = this.now()
            const workloadKey = runtimeQuotaWorkloadKey(input)
            const requestDecision: RateLimitDecision =
                yield* this.requestLimiter.consume(workloadKey)
            if (!requestDecision.allowed) {
                return {
                    allowed: false as const,
                    retryAfterMs: requestDecision.retryAfterMs,
                    code: 'TOO_MANY_REQUESTS',
                    message: 'Request rate limit exceeded',
                }
            }

            const leaseKind = input.stream ? 'stream' : 'concurrency'
            const leaseId = randomUUID()
            const result = yield* this.store
                .acquireQuota({
                    workloadKey,
                    now,
                    mutation: input.mutation,
                    mutationWindowMs: this.config.mutationWindowMs,
                    mutationMax: this.config.mutationMax,
                    leaseKind,
                    leaseMax:
                        leaseKind === 'stream'
                            ? this.config.maxStreams
                            : this.config.maxConcurrency,
                    leaseRetryAfterMs: this.config.leaseRetryAfterMs,
                    leaseId,
                })
                .pipe(Effect.mapError(unavailable))
            if (!result.allowed) {
                return {
                    allowed: false as const,
                    retryAfterMs: result.retryAfterMs,
                    code: result.code,
                    message: result.message,
                }
            }
            return {
                allowed: true as const,
                remaining: requestDecision.remaining,
                leaseId,
            }
        })
    }

    release(
        input: UnixRateLimitReleaseInput
    ): Effect.Effect<void, RateLimitUnavailableError> {
        if (input.leaseId === undefined) return Effect.void
        return this.store
            .releaseQuotaLease({
                workloadKey: runtimeQuotaWorkloadKey(input),
                leaseId: input.leaseId,
            })
            .pipe(Effect.mapError(unavailable))
    }
}

/** The runtime app door's quota tag; `live` is the implementation class above. */
export class RuntimeQuotaService extends Context.Service<
    RuntimeQuotaService,
    RuntimeQuotaServiceShape
>()('node-agent/RuntimeQuotaService') {
    static readonly live = RuntimeQuotaServiceImpl
}
