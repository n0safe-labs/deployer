import { Context, Effect } from 'effect'

import {
    runtimeUsageQuerySchema,
    runtimeUsageReadSchema,
    runtimeUsageSchema,
    type RuntimeUsageQuota,
} from '@deployer/runtime-app-contracts'

import { NodeState } from '../../node/services/node-state/node-state.service'

import {
    RuntimeDomainGateway,
    RuntimeDomainUnavailableError,
    type RuntimeDomainCall,
    type RuntimeDomainError,
    type RuntimeUsageQuery,
    type RuntimeUsageRead,
} from './runtime-domain-gateway.service'
import {
    RuntimeQuotaPolicyService,
    provideRuntimeQuotaPolicyContext,
    runtimeDefaultsQuotaSummary,
    runtimeQuotaSummaryFromResolution,
} from './runtime-quota-policy.service'
import { RuntimeUsageMeter } from './runtime-usage-meter.service'

export class RuntimeUsageInvalidArgumentError extends Error {
    readonly code = 'INVALID_ARGUMENT' as const

    constructor(
        readonly reason: string,
        message: string
    ) {
        super(message)
        this.name = 'RuntimeUsageInvalidArgumentError'
    }
}

export class RuntimeUsageStoreUnavailableError extends Error {
    readonly code = 'UNAVAILABLE' as const
    readonly reason = 'usage_store_unavailable' as const

    constructor() {
        super('Runtime usage store is unavailable')
        this.name = 'RuntimeUsageStoreUnavailableError'
    }
}

export class RuntimeUsageQuotaPolicyUnavailableError extends Error {
    readonly code = 'UNAVAILABLE' as const
    readonly reason = 'quota_policy_unavailable' as const

    constructor() {
        super('Runtime quota policy is unavailable')
        this.name = 'RuntimeUsageQuotaPolicyUnavailableError'
    }
}

export type RuntimeUsageServiceOptions = {
    readonly now?: () => Date | number
}

type UsageSeriesBucket = RuntimeUsageRead['series'][number]

function sumWithinWindow(
    series: readonly UsageSeriesBucket[],
    nowMs: number,
    windowMs: number,
    field: 'requests' | 'mutations'
): number {
    let total = 0
    for (const bucket of series) {
        if (bucket[field] <= 0) continue
        const atMs = Date.parse(bucket.bucketStart)
        if (!Number.isFinite(atMs)) continue
        if (atMs >= nowMs - windowMs && atMs <= nowMs) {
            total += bucket[field]
        }
    }
    return total
}

export type RuntimeUsageServiceShape = {
    readonly get: (
        call: RuntimeDomainCall,
        query: RuntimeUsageQuery | { readonly range?: string }
    ) => Effect.Effect<
        RuntimeUsageRead & {
            readonly quota: RuntimeUsageQuota
        },
        | RuntimeUsageInvalidArgumentError
        | RuntimeUsageStoreUnavailableError
        | RuntimeUsageQuotaPolicyUnavailableError
        | RuntimeDomainError,
        | RuntimeDomainGateway
        | RuntimeUsageMeter
        | NodeState
        | RuntimeQuotaPolicyService
    >
}

export class RuntimeUsageServiceImpl implements RuntimeUsageServiceShape {
    private readonly now: () => Date | number

    constructor(options: RuntimeUsageServiceOptions = {}) {
        this.now = options.now ?? (() => new Date())
    }

    get(
        call: RuntimeDomainCall,
        query: RuntimeUsageQuery | { readonly range?: string }
    ): ReturnType<RuntimeUsageServiceShape['get']> {
        return Effect.gen({ self: this }, function* () {
            const parsedQuery = runtimeUsageQuerySchema.safeParse(query)
            if (!parsedQuery.success) {
                return yield* Effect.fail(
                    new RuntimeUsageInvalidArgumentError(
                        'invalid_range',
                        'Runtime usage range is invalid'
                    )
                )
            }
            const range = parsedQuery.data.range
            const meter = yield* RuntimeUsageMeter
            yield* meter
                .flush()
                .pipe(
                    Effect.mapError(
                        () => new RuntimeUsageStoreUnavailableError()
                    )
                )
            const gateway = yield* RuntimeDomainGateway
            const result = yield* gateway.getUsage(call, { range })
            const parsedRead = runtimeUsageReadSchema.safeParse(result)
            if (!parsedRead.success) {
                return yield* Effect.fail(
                    new RuntimeDomainUnavailableError(
                        'runtime',
                        'invalid_response'
                    )
                )
            }
            const read = parsedRead.data
            const quotaPolicy = yield* RuntimeQuotaPolicyService
            const summary = !quotaPolicy.syncEnabled
                ? runtimeDefaultsQuotaSummary()
                : yield* provideRuntimeQuotaPolicyContext(
                      quotaPolicy.syncIfNeeded(call)
                  ).pipe(
                      Effect.mapError(
                          () => new RuntimeUsageQuotaPolicyUnavailableError()
                      ),
                      Effect.flatMap((resolution) => {
                          if (resolution === null) {
                              return Effect.succeed(
                                  runtimeDefaultsQuotaSummary()
                              )
                          }
                          const mapped =
                              runtimeQuotaSummaryFromResolution(resolution)
                          return mapped === null
                              ? Effect.fail(
                                    new RuntimeUsageQuotaPolicyUnavailableError()
                                )
                              : Effect.succeed(mapped)
                      })
                  )
            const nowValue = this.now()
            const nowMs =
                nowValue instanceof Date ? nowValue.getTime() : nowValue
            const usedRequests =
                read.sampleCount === 0
                    ? null
                    : sumWithinWindow(
                          read.series,
                          nowMs,
                          summary.requestWindowMs,
                          'requests'
                      )
            const usedMutations =
                read.sampleCount === 0
                    ? null
                    : sumWithinWindow(
                          read.series,
                          nowMs,
                          summary.mutationWindowMs,
                          'mutations'
                      )
            const quota = {
                ...summary,
                used: {
                    requests: usedRequests,
                    mutations: usedMutations,
                },
                remaining: {
                    requests:
                        usedRequests === null
                            ? null
                            : Math.max(0, summary.requestMax - usedRequests),
                    mutations:
                        usedMutations === null
                            ? null
                            : Math.max(0, summary.mutationMax - usedMutations),
                },
            }
            const parsed = runtimeUsageSchema.safeParse({
                ...read,
                quota,
            })
            if (!parsed.success) {
                return yield* Effect.fail(
                    new RuntimeDomainUnavailableError(
                        'runtime',
                        'invalid_response'
                    )
                )
            }
            return parsed.data
        })
    }
}

export class RuntimeUsageService extends Context.Service<
    RuntimeUsageService,
    RuntimeUsageServiceShape
>()('node-agent/RuntimeUsageService') {
    static readonly live = RuntimeUsageServiceImpl
}
