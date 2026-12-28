import { Context, Effect } from 'effect'

import { healthInternalContract } from '@deployer/health-contracts'
import { healthInternalToken } from '@deployer/shared/core/authz/health-internal-token'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { StorageFailure } from '@deployer/shared/core/modules/database/storage-failure'
import { ServiceClients } from '@deployer/shared/server'

import {
    toServiceHealthAlerting,
    toServiceHealthEnvironments,
    toServiceHealthHistory,
    toServiceHealthLastProbe,
    toServiceHealthUptime,
    type ServiceHealthEnvironmentInput,
    type ServiceHealthHistorySnapshot,
    type ServiceHealthProbeRow,
    type ServiceHealthStatusCount,
} from '../service-health-history.model'

/**
 * The history read the Health tab composes.
 *
 * ── WHY THIS CALLS HEALTH INSTEAD OF READING ITS TABLES ────────────────────
 * `health_checks` and `service_health_configs` are health-owned. Reading them here
 * made a schema change a cross-service edit; the owner now answers the question
 * (`healthInternalContract.history`) and this maps the answer with the same model
 * functions as before.
 *
 * ── WHY A FAILED CALL IS A `StorageFailure` ─────────────────────────────────
 * The service marks the history block `notChecked` on this typed failure instead of
 * failing the whole Health tab. A missing platform secret and an unreachable health
 * service are both "the store did not answer", which is exactly that decision.
 */
export type ServiceHealthHistoryReads = {
    readonly read: (
        serviceId: string
    ) => Effect.Effect<
        ServiceHealthHistorySnapshot,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
}

type EnvironmentCountRow = {
    readonly environmentId: string | null
    readonly environmentName: string | null
    readonly status: ServiceHealthStatusCount['status']
    readonly day: number | string
    readonly week: number | string
    readonly month: number | string
}

type EnvironmentLatestRow = ServiceHealthProbeRow & {
    readonly environmentId: string | null
    readonly environmentName: string | null
}

/**
 * Fold the per-environment aggregate rows into one input per environment.
 *
 * Health returns one row per (environment, status); the screen wants one row per
 * environment with three status buckets. A null `environmentId` cannot be an
 * environment (the relation says so), so it is dropped here rather than rendered
 * as an unnamed row.
 */
function environmentInputsOf(
    counts: readonly EnvironmentCountRow[],
    latest: readonly EnvironmentLatestRow[]
): ServiceHealthEnvironmentInput[] {
    const buckets = new Map<string, ServiceHealthEnvironmentInput>()
    const bucketOf = (row: EnvironmentCountRow) => {
        const id = row.environmentId
        if (id === null) return null
        const existing = buckets.get(id)
        if (existing !== undefined) return existing
        const created: ServiceHealthEnvironmentInput = {
            environmentId: id,
            environment: row.environmentName,
            day: [],
            week: [],
            month: [],
            lastProbe: null,
        }
        buckets.set(id, created)
        return created
    }
    for (const row of counts) {
        const bucket = bucketOf(row)
        if (bucket === null) continue
        bucket.day.push({ status: row.status, count: Number(row.day) })
        bucket.week.push({ status: row.status, count: Number(row.week) })
        bucket.month.push({ status: row.status, count: Number(row.month) })
    }
    for (const row of latest) {
        if (row.environmentId === null) continue
        const bucket = buckets.get(row.environmentId)
        if (bucket === undefined) continue
        buckets.set(row.environmentId, { ...bucket, lastProbe: row })
    }
    return [...buckets.values()]
}

class ServiceHealthHistoryRepositoryImpl implements ServiceHealthHistoryReads {
    read(serviceId: string): ReturnType<ServiceHealthHistoryReads['read']> {
        return Effect.gen(function* () {
            const token = yield* healthInternalToken({ source: 'svc-bff' })
            const clients = yield* ServiceClients
            const result = yield* clients
                .systemActorEffectFor(
                    'health',
                    healthInternalContract,
                    token
                )
                .history({ serviceId })

            return {
                history: toServiceHealthHistory(result.history),
                uptime: toServiceHealthUptime(
                    result.day,
                    result.week,
                    result.month
                ),
                lastProbe:
                    result.latest === null
                        ? null
                        : toServiceHealthLastProbe(result.latest),
                alerting: toServiceHealthAlerting(
                    result.config,
                    result.lastFailureAt,
                    result.lastRecoveryAt
                ),
                environments: toServiceHealthEnvironments(
                    environmentInputsOf(
                        result.environments,
                        result.environmentLatest
                    )
                ),
            }
        }).pipe(
            Effect.mapError((cause) =>
                cause instanceof StorageFailure
                    ? cause
                    : new StorageFailure({ cause })
            )
        )
    }
}

export class ServiceHealthHistoryRepository extends Context.Service<
    ServiceHealthHistoryRepository,
    ServiceHealthHistoryReads
>()('bff/ServiceHealthHistoryRepository') {
    static readonly live = ServiceHealthHistoryRepositoryImpl
}
