import { Context, Effect, Exit } from 'effect'

import type { WorkloadPrincipal } from '@deployer/effect-unix'
import type {
    RateLimitUnavailableError,
    UnixRateLimitDecision,
    UnixRateLimitInput,
    UnixRateLimitReleaseInput,
    UnixRateLimiterShape,
} from '@deployer/effect-unix'
import {
    RUNTIME_USAGE_BUCKET_SECONDS,
    type runtimeUsageRecordInputSchema,
} from '@deployer/runtime-app-contracts'

import { NodeState } from '../../node/services/node-state/node-state.service'

import {
    RuntimeDomainGateway,
    RuntimeDomainUnavailableError,
    type RuntimeDomainCall,
} from './runtime-domain-gateway.service'

import type { z } from 'zod/v4'

const BUCKET_MS = RUNTIME_USAGE_BUCKET_SECONDS * 1000
export const RUNTIME_USAGE_FLUSH_THRESHOLD = 50
export const RUNTIME_USAGE_FLUSH_INTERVAL_MS = 30_000

type UsageSample = z.infer<
    typeof runtimeUsageRecordInputSchema
>['samples'][number]

export type RuntimeUsageCounters = {
    readonly requests: number
    readonly mutations: number
    readonly streamOpens: number
    readonly rateLimitRefusals: number
    readonly bytesIn: number
    readonly bytesOut: number
}

type MutableCounters = {
    requests: number
    mutations: number
    streamOpens: number
    rateLimitRefusals: number
    bytesIn: number
    bytesOut: number
}

type MeterBucket = {
    readonly key: string
    readonly bucketStart: string
    workload: WorkloadPrincipal
    requestId: string
    traceparent: string | null | undefined
    counters: MutableCounters
    flushed: MutableCounters
}

export type RuntimeUsageMeterRecordInput = {
    readonly workload: WorkloadPrincipal
    readonly procedure: string
    readonly mutation: boolean
    readonly stream: boolean
    readonly bytesIn?: number
    readonly bytesOut?: number
    readonly requestId?: string
    readonly traceparent?: string | null
}

export type RuntimeUsageMeterRefusalInput = {
    readonly workload: WorkloadPrincipal
    readonly requestId?: string
    readonly traceparent?: string | null
}

export type RuntimeUsageMeterOptions = {
    readonly now?: () => number | Date
    readonly flushThreshold?: number
    readonly flushIntervalMs?: number
}

function zeroCounters(): MutableCounters {
    return {
        requests: 0,
        mutations: 0,
        streamOpens: 0,
        rateLimitRefusals: 0,
        bytesIn: 0,
        bytesOut: 0,
    }
}

function sameCounters(
    left: RuntimeUsageCounters,
    right: RuntimeUsageCounters
): boolean {
    return (
        left.requests === right.requests &&
        left.mutations === right.mutations &&
        left.streamOpens === right.streamOpens &&
        left.rateLimitRefusals === right.rateLimitRefusals &&
        left.bytesIn === right.bytesIn &&
        left.bytesOut === right.bytesOut
    )
}

function nonNegativeInt(value: number | undefined): number {
    if (value === undefined || !Number.isFinite(value) || value <= 0) return 0
    return Math.trunc(value)
}

function workloadKeyOf(workload: {
    readonly workloadId: string
    readonly deploymentId: string
}): string {
    return `${workload.workloadId}|${workload.deploymentId}`
}

function mergeWorkload(
    existing: WorkloadPrincipal | undefined,
    incoming: WorkloadPrincipal
): WorkloadPrincipal {
    if (existing === undefined) return { ...incoming }
    const organizationId =
        typeof incoming.organizationId === 'string' &&
        incoming.organizationId !== ''
            ? incoming.organizationId
            : existing.organizationId
    const environmentId =
        typeof incoming.environmentId === 'string' &&
        incoming.environmentId !== ''
            ? incoming.environmentId
            : existing.environmentId
    return {
        ...existing,
        ...incoming,
        ...(organizationId === undefined ? {} : { organizationId }),
        ...(environmentId === undefined ? {} : { environmentId }),
    }
}

export function workloadPrincipalFromRateInput(
    input: UnixRateLimitInput
): WorkloadPrincipal {
    return {
        workloadId: input.workloadId,
        serviceId: input.serviceId,
        deploymentId: input.deploymentId,
        projectId: input.projectId,
        environment: input.environment,
        node: input.node,
        scopes: [],
        expiresAt: 0,
    }
}

export type RuntimeUsageMeterShape = {
    readonly record: (
        input: RuntimeUsageMeterRecordInput
    ) => Effect.Effect<void>
    readonly recordRefusal: (
        input: RuntimeUsageMeterRefusalInput,
        reason?: string
    ) => Effect.Effect<void>
    readonly recordBytesSync: (
        workload: WorkloadPrincipal,
        bytesIn: number,
        bytesOut: number,
        requestId?: string,
        traceparent?: string | null
    ) => void
    readonly flush: () => Effect.Effect<
        void,
        RuntimeDomainUnavailableError,
        RuntimeDomainGateway | NodeState
    >
    readonly flushIfDue: (
        nowMs?: number
    ) => Effect.Effect<
        void,
        RuntimeDomainUnavailableError,
        RuntimeDomainGateway | NodeState
    >
}

export class RuntimeUsageMeterImpl implements RuntimeUsageMeterShape {
    private readonly buckets = new Map<string, MeterBucket>()
    private readonly identities = new Map<string, WorkloadPrincipal>()
    private readonly now: () => number
    private readonly flushThreshold: number
    private readonly flushIntervalMs: number
    private lastFlushMs: number
    private pendingEvents = 0

    constructor(options: RuntimeUsageMeterOptions = {}) {
        const sourceNow = options.now
        this.now =
            sourceNow === undefined
                ? () => Date.now()
                : () => {
                      const value = sourceNow()
                      return value instanceof Date ? value.getTime() : value
                  }
        this.flushThreshold =
            options.flushThreshold ?? RUNTIME_USAGE_FLUSH_THRESHOLD
        this.flushIntervalMs =
            options.flushIntervalMs ?? RUNTIME_USAGE_FLUSH_INTERVAL_MS
        this.lastFlushMs = this.now()
    }

    private resolveWorkload(workload: WorkloadPrincipal): WorkloadPrincipal {
        const key = workloadKeyOf(workload)
        const existing = this.identities.get(key)
        const merged = mergeWorkload(existing, workload)
        const hasIdentity =
            typeof merged.organizationId === 'string' &&
            merged.organizationId !== '' &&
            typeof merged.environmentId === 'string' &&
            merged.environmentId !== ''
        if (hasIdentity) this.identities.set(key, merged)
        else if (existing === undefined) this.identities.set(key, merged)
        return merged
    }

    private bucketFor(
        workloadInput: WorkloadPrincipal,
        info: {
            readonly requestId?: string
            readonly traceparent?: string | null
        }
    ): MeterBucket {
        const workload = this.resolveWorkload(workloadInput)
        const bucketMs = Math.floor(this.now() / BUCKET_MS) * BUCKET_MS
        const bucketStart = new Date(bucketMs).toISOString()
        const key = `${workload.workloadId}|${workload.deploymentId}|${bucketStart}`
        let bucket = this.buckets.get(key)
        if (bucket === undefined) {
            bucket = {
                key,
                bucketStart,
                workload,
                requestId: info.requestId ?? 'usage-meter',
                traceparent: info.traceparent,
                counters: zeroCounters(),
                flushed: zeroCounters(),
            }
            this.buckets.set(key, bucket)
        } else {
            bucket.workload = mergeWorkload(bucket.workload, workload)
            if (info.requestId !== undefined && info.requestId !== '') {
                bucket.requestId = info.requestId
            }
            if (info.traceparent !== undefined) {
                bucket.traceparent = info.traceparent
            }
        }
        return bucket
    }

    record(input: RuntimeUsageMeterRecordInput): Effect.Effect<void> {
        return Effect.sync(() => {
            const bucket = this.bucketFor(input.workload, {
                ...(input.requestId === undefined
                    ? {}
                    : { requestId: input.requestId }),
                ...(input.traceparent === undefined
                    ? {}
                    : { traceparent: input.traceparent }),
            })
            bucket.counters.requests += 1
            if (input.mutation) bucket.counters.mutations += 1
            if (input.stream) bucket.counters.streamOpens += 1
            bucket.counters.bytesIn += nonNegativeInt(input.bytesIn)
            bucket.counters.bytesOut += nonNegativeInt(input.bytesOut)
            this.pendingEvents += 1
        })
    }

    recordRefusal(
        input: RuntimeUsageMeterRefusalInput,
        _reason?: string
    ): Effect.Effect<void> {
        return Effect.sync(() => {
            const bucket = this.bucketFor(input.workload, {
                ...(input.requestId === undefined
                    ? {}
                    : { requestId: input.requestId }),
                ...(input.traceparent === undefined
                    ? {}
                    : { traceparent: input.traceparent }),
            })
            bucket.counters.rateLimitRefusals += 1
            this.pendingEvents += 1
        })
    }

    recordBytesSync(
        workload: WorkloadPrincipal,
        bytesIn: number,
        bytesOut: number,
        requestId?: string,
        traceparent?: string | null
    ): void {
        const bucket = this.bucketFor(workload, {
            ...(requestId === undefined ? {} : { requestId }),
            ...(traceparent === undefined ? {} : { traceparent }),
        })
        bucket.counters.bytesIn += nonNegativeInt(bytesIn)
        bucket.counters.bytesOut += nonNegativeInt(bytesOut)
    }

    private dirtyBuckets(): MeterBucket[] {
        return [...this.buckets.values()].filter(
            (bucket) => !sameCounters(bucket.counters, bucket.flushed)
        )
    }

    flush(): ReturnType<RuntimeUsageMeterShape['flush']> {
        return Effect.gen({ self: this }, function* () {
            const gateway = yield* RuntimeDomainGateway
            const dirty = this.dirtyBuckets()
            if (dirty.length === 0) {
                this.lastFlushMs = this.now()
                return
            }
            const pendingSnapshot = this.pendingEvents
            const groups = new Map<
                string,
                {
                    workload: WorkloadPrincipal
                    requestId: string
                    traceparent: string | null | undefined
                    buckets: {
                        readonly bucket: MeterBucket
                        readonly snapshot: RuntimeUsageCounters
                    }[]
                }
            >()
            for (const bucket of dirty) {
                const workload = this.resolveWorkload(bucket.workload)
                bucket.workload = workload
                const key = workloadKeyOf(workload)
                const snapshot: RuntimeUsageCounters = {
                    requests: bucket.counters.requests,
                    mutations: bucket.counters.mutations,
                    streamOpens: bucket.counters.streamOpens,
                    rateLimitRefusals: bucket.counters.rateLimitRefusals,
                    bytesIn: bucket.counters.bytesIn,
                    bytesOut: bucket.counters.bytesOut,
                }
                const existing = groups.get(key)
                if (existing === undefined) {
                    groups.set(key, {
                        workload,
                        requestId: bucket.requestId,
                        traceparent: bucket.traceparent,
                        buckets: [{ bucket, snapshot }],
                    })
                } else {
                    existing.workload = mergeWorkload(
                        existing.workload,
                        workload
                    )
                    existing.requestId = bucket.requestId
                    existing.traceparent = bucket.traceparent
                    existing.buckets.push({ bucket, snapshot })
                }
            }

            for (const group of groups.values()) {
                const sorted = [...group.buckets].sort((left, right) =>
                    left.bucket.bucketStart.localeCompare(
                        right.bucket.bucketStart
                    )
                )
                for (let index = 0; index < sorted.length; index += 500) {
                    const chunk = sorted.slice(index, index + 500)
                    const samples: UsageSample[] = chunk.map(
                        ({ bucket, snapshot }) => ({
                            sampleKey: `${bucket.workload.deploymentId}:${bucket.workload.node}:${bucket.bucketStart}:all`,
                            procedure: '',
                            bucketStart: bucket.bucketStart,
                            requests: snapshot.requests,
                            mutations: snapshot.mutations,
                            streamOpens: snapshot.streamOpens,
                            rateLimitRefusals: snapshot.rateLimitRefusals,
                            bytesIn: snapshot.bytesIn,
                            bytesOut: snapshot.bytesOut,
                        })
                    )
                    const call: RuntimeDomainCall = {
                        workload: group.workload,
                        requestId: group.requestId,
                        traceparent: group.traceparent ?? null,
                    }
                    const exit = yield* Effect.exit(
                        gateway.recordUsage(call, { samples })
                    )
                    if (Exit.isFailure(exit)) {
                        return yield* Effect.fail(
                            new RuntimeDomainUnavailableError(
                                'runtime',
                                'usage_store_unavailable'
                            )
                        )
                    }
                    for (const { bucket, snapshot } of chunk) {
                        bucket.flushed = { ...snapshot }
                    }
                }
            }

            this.lastFlushMs = this.now()
            this.pendingEvents = Math.max(
                0,
                this.pendingEvents - pendingSnapshot
            )
        })
    }

    flushIfDue(
        nowMs?: number
    ): ReturnType<RuntimeUsageMeterShape['flushIfDue']> {
        return Effect.gen({ self: this }, function* () {
            if (this.dirtyBuckets().length === 0) return
            const now = nowMs ?? this.now()
            if (
                this.pendingEvents < this.flushThreshold &&
                now - this.lastFlushMs < this.flushIntervalMs
            ) {
                return
            }
            yield* this.flush()
        })
    }
}

export class RuntimeUsageMeter extends Context.Service<
    RuntimeUsageMeter,
    RuntimeUsageMeterShape
>()('node-agent/RuntimeUsageMeter') {
    static readonly live = RuntimeUsageMeterImpl
}

export type RuntimeQuotaWithUsageShape = UnixRateLimiterShape & {
    readonly release: (
        input: UnixRateLimitReleaseInput
    ) => Effect.Effect<void, RateLimitUnavailableError>
}

/**
 * Wrap the node's quota implementation so every admitted/refused call is
 * counted in the usage meter and delivered in the background when due.
 * The returned `release` is a bound arrow property (the transport extracts it
 * unbound).
 */
export function meterRuntimeQuota(
    quota: RuntimeQuotaWithUsageShape,
    meter: RuntimeUsageMeterShape,
    deps: {
        readonly gateway: RuntimeDomainGateway['Service']
        readonly nodeState: NodeState['Service']
    }
): RuntimeQuotaWithUsageShape {
    const flushDue = meter.flushIfDue().pipe(
        Effect.provideService(RuntimeDomainGateway, deps.gateway),
        Effect.provideService(NodeState, deps.nodeState),
        Effect.catch(() => Effect.void)
    )
    return {
        check: (
            input: UnixRateLimitInput
        ): Effect.Effect<UnixRateLimitDecision, RateLimitUnavailableError> =>
            quota.check(input).pipe(
                Effect.tap((decision) => {
                    const workload = workloadPrincipalFromRateInput(input)
                    if (decision.allowed) {
                        return meter
                            .record({
                                workload,
                                procedure: input.procedure,
                                mutation: input.mutation,
                                stream: input.stream,
                                requestId: input.requestId,
                            })
                            .pipe(Effect.andThen(flushDue))
                    }
                    return meter
                        .recordRefusal(
                            { workload, requestId: input.requestId },
                            decision.code
                        )
                        .pipe(Effect.andThen(flushDue))
                })
            ),
        release: (
            input: UnixRateLimitReleaseInput
        ): Effect.Effect<void, RateLimitUnavailableError> =>
            quota.release(input),
    }
}
