import { and, asc, eq, gte } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { runtimeUsageSamples } from '@deployer/schema/global/runtime/metering'
import {
    DatabasePort,
    storage,
    type StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

import type { RuntimeAppUsageRow } from '../runtime-app-usage.model'

export type RuntimeAppUsageFilter = {
    readonly organizationId: string
    readonly from: Date
    readonly projectId?: string
    readonly serviceId?: string
}

export type RuntimeAppUsageRepositoryShape = {
    readonly listSamples: (
        input: RuntimeAppUsageFilter
    ) => Effect.Effect<
        readonly RuntimeAppUsageRow[],
        StorageFailure,
        DatabasePort
    >
}

/** The runtime-app usage store, always scoped by the caller's organization. */
export class RuntimeAppUsageRepository extends Context.Service<
    RuntimeAppUsageRepository,
    RuntimeAppUsageRepositoryShape
>()('bff/RuntimeAppUsageRepository') {
    static readonly live = class RuntimeAppUsageRepositoryImpl implements RuntimeAppUsageRepositoryShape {
        listSamples(
            input: RuntimeAppUsageFilter
        ): ReturnType<RuntimeAppUsageRepositoryShape['listSamples']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const clauses = [
                        eq(
                            runtimeUsageSamples.organizationId,
                            input.organizationId
                        ),
                        gte(runtimeUsageSamples.bucketStart, input.from),
                        ...(input.projectId === undefined
                            ? []
                            : [
                                  eq(
                                      runtimeUsageSamples.projectId,
                                      input.projectId
                                  ),
                              ]),
                        ...(input.serviceId === undefined
                            ? []
                            : [
                                  eq(
                                      runtimeUsageSamples.serviceId,
                                      input.serviceId
                                  ),
                              ]),
                    ]
                    const rows = await db
                        .select({
                            organizationId: runtimeUsageSamples.organizationId,
                            bucketStart: runtimeUsageSamples.bucketStart,
                            requests: runtimeUsageSamples.requests,
                            mutations: runtimeUsageSamples.mutations,
                            streamOpens: runtimeUsageSamples.streamOpens,
                            rateLimitRefusals:
                                runtimeUsageSamples.rateLimitRefusals,
                            bytesIn: runtimeUsageSamples.bytesIn,
                            bytesOut: runtimeUsageSamples.bytesOut,
                            serviceId: runtimeUsageSamples.serviceId,
                            projectId: runtimeUsageSamples.projectId,
                        })
                        .from(runtimeUsageSamples)
                        .where(and(...clauses))
                        .orderBy(
                            asc(runtimeUsageSamples.bucketStart),
                            asc(runtimeUsageSamples.id)
                        )
                    return rows
                })
            })
        }
    }
}
