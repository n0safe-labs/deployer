import { and, desc, eq } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    healthChecks,
    runtimeHealthReports,
} from '@deployer/schema/global/health/health'
import { services } from '@deployer/schema/global/project/deployment'
import {
    DatabasePort,
    storage,
    type StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

import {
    mapHealthReportRow,
    type RuntimeAppHealthProbeRow,
    type RuntimeAppHealthReportRow,
} from '../runtime-app-health.model'

export type RuntimeAppHealthReportFilter = {
    readonly organizationId: string
    readonly serviceId: string
    readonly deploymentId?: string
    readonly environment?: string
    readonly limit: number
}

export type RuntimeAppHealthRepositoryShape = {
    readonly serviceInOrganization: (
        organizationId: string,
        serviceId: string
    ) => Effect.Effect<boolean, StorageFailure, DatabasePort>
    readonly listReports: (
        input: RuntimeAppHealthReportFilter
    ) => Effect.Effect<
        readonly RuntimeAppHealthReportRow[],
        StorageFailure,
        DatabasePort
    >
    readonly latestProbe: (
        serviceId: string
    ) => Effect.Effect<
        RuntimeAppHealthProbeRow | null,
        StorageFailure,
        DatabasePort
    >
}

export class RuntimeAppHealthRepository extends Context.Service<
    RuntimeAppHealthRepository,
    RuntimeAppHealthRepositoryShape
>()('bff/RuntimeAppHealthRepository') {
    static readonly live = class RuntimeAppHealthRepositoryImpl implements RuntimeAppHealthRepositoryShape {
        serviceInOrganization(
            organizationId: string,
            serviceId: string
        ): ReturnType<
            RuntimeAppHealthRepositoryShape['serviceInOrganization']
        > {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const [row] = await db
                        .select({ id: services.id })
                        .from(services)
                        .where(
                            and(
                                eq(services.id, serviceId),
                                eq(services.organizationId, organizationId)
                            )
                        )
                        .limit(1)
                    return row !== undefined
                })
            })
        }

        listReports(
            input: RuntimeAppHealthReportFilter
        ): ReturnType<RuntimeAppHealthRepositoryShape['listReports']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const clauses = [
                        eq(
                            runtimeHealthReports.organizationId,
                            input.organizationId
                        ),
                        eq(runtimeHealthReports.serviceId, input.serviceId),
                        ...(input.deploymentId === undefined
                            ? []
                            : [
                                  eq(
                                      runtimeHealthReports.deploymentId,
                                      input.deploymentId
                                  ),
                              ]),
                        ...(input.environment === undefined
                            ? []
                            : [
                                  eq(
                                      runtimeHealthReports.environment,
                                      input.environment
                                  ),
                              ]),
                    ]
                    const rows = await db
                        .select()
                        .from(runtimeHealthReports)
                        .where(and(...clauses))
                        .orderBy(
                            desc(runtimeHealthReports.receivedAt),
                            desc(runtimeHealthReports.id)
                        )
                        .limit(input.limit)
                    return rows.map((row) => ({
                        ...mapHealthReportRow(row),
                        organizationId: row.organizationId,
                    }))
                })
            })
        }

        latestProbe(
            serviceId: string
        ): ReturnType<RuntimeAppHealthRepositoryShape['latestProbe']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const [row] = await db
                        .select({
                            status: healthChecks.status,
                            checkedAt: healthChecks.checkedAt,
                        })
                        .from(healthChecks)
                        .where(eq(healthChecks.serviceId, serviceId))
                        .orderBy(desc(healthChecks.checkedAt))
                        .limit(1)
                    return row ?? null
                })
            })
        }
    }
}
