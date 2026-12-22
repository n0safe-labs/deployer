import { Context, Effect } from 'effect'

import type {
    TracesDetail,
    TracesSearchQuery,
    TracesSearchResult,
    TracesStoreStatus,
} from '@deployer/bff-contracts/modules/traces/traces'
import type { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import {
    TracesQueryInvalidError,
    TracesStoreUnavailableError,
} from './traces.errors'
import { TracesRepository } from './traces.repository'
import {
    buildTraceDetail,
    buildTraceSearchFilters,
    errorMessageOf,
    normalizeTraceId,
    storeStatus,
} from './traces.rules'

export type TracesServiceOptions = {
    readonly now?: () => Date
}

export type TracesServiceShape = {
    readonly status: () => Effect.Effect<
        TracesStoreStatus,
        never,
        TracesRepository | DatabasePort
    >
    readonly search: (
        query: TracesSearchQuery
    ) => Effect.Effect<
        TracesSearchResult,
        TracesStoreUnavailableError,
        TracesRepository | DatabasePort
    >
    readonly get: (
        traceId: string
    ) => Effect.Effect<
        TracesDetail,
        TracesQueryInvalidError | TracesStoreUnavailableError,
        TracesRepository | DatabasePort
    >
}

class TracesServiceImpl implements TracesServiceShape {
    private readonly now: () => Date

    constructor(options: TracesServiceOptions = {}) {
        this.now = options.now ?? (() => new Date())
    }

    status(): ReturnType<TracesServiceShape['status']> {
        const now = this.now
        return Effect.gen(function* () {
            const repository = yield* TracesRepository
            const result = yield* repository.checkStore().pipe(Effect.result)
            const checkedAt = now()
            if (result._tag === 'Failure') {
                return storeStatus(
                    false,
                    errorMessageOf(result.failure),
                    checkedAt
                )
            }
            return storeStatus(true, null, checkedAt)
        })
    }

    search(query: TracesSearchQuery): ReturnType<TracesServiceShape['search']> {
        const now = this.now
        return Effect.gen(function* () {
            const repository = yield* TracesRepository
            const filters = buildTraceSearchFilters(query, now())
            const result = yield* repository.search(filters).pipe(
                Effect.mapError(
                    (cause) =>
                        new TracesStoreUnavailableError({
                            reason: errorMessageOf(cause),
                        })
                )
            )
            return {
                status: storeStatus(true, null, now()),
                traces: [...result.traces],
                truncated: result.truncated,
            }
        })
    }

    get(traceId: string): ReturnType<TracesServiceShape['get']> {
        const now = this.now
        return Effect.gen(function* () {
            const normalized = normalizeTraceId(traceId)
            if (normalized === null) {
                return yield* Effect.fail(
                    new TracesQueryInvalidError({
                        reason: 'a trace id is 32 hexadecimal characters',
                    })
                )
            }
            const repository = yield* TracesRepository
            const spans = yield* repository.get(normalized).pipe(
                Effect.mapError(
                    (cause) =>
                        new TracesStoreUnavailableError({
                            reason: errorMessageOf(cause),
                        })
                )
            )
            return {
                status: storeStatus(true, null, now()),
                ...buildTraceDetail(normalized, spans),
            }
        })
    }
}

export class TracesService extends Context.Service<
    TracesService,
    TracesServiceShape
>()('bff/TracesService') {
    static readonly live = TracesServiceImpl
}
