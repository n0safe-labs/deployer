import { Context, Effect } from 'effect'

import { healthInternalContract } from '@deployer/health-contracts'
import { projectInternalContract } from '@deployer/project-contracts'
import { runtimeInternalContract } from '@deployer/runtime-contracts'
import { healthInternalToken } from '@deployer/shared/core/authz/health-internal-token'
import { projectInternalToken } from '@deployer/shared/core/authz/project-internal-token'
import { runtimeInternalToken } from '@deployer/shared/core/authz/runtime-internal-token'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { StorageFailure } from '@deployer/shared/core/modules/database/storage-failure'
import { ServiceClients } from '@deployer/shared/server'

import type {
    RawDeploymentCounts,
    RawInventoryCounts,
    RawProjectDeploymentSlo,
    RawQueueCounts,
    RawRecentDeployment,
    RawServiceSlo,
} from '../domain/platform-metrics.model'

/**
 * Normalise a contract date to the ISO string the metrics model carries.
 * Accepts a Date (decoded) or an ISO string (wire fallback), matching the other
 * BFF internal-contract mappers.
 */
function isoOf(value: Date | string): string {
    const date = value instanceof Date ? value : new Date(value)
    return date.toISOString()
}

/**
 * The platform-wide counts the metrics summary needs.
 *
 * ── WHY THESE CALL THE OWNING SERVICES ──────────────────────────────────────
 * Deployments and queues belong to runtime; services, projects and groups belong
 * to project. Each family is read through that owner's internal contract instead
 * of opening its tables here, with a signed system-actor claim minted for the
 * call. A dead owner must not blank every other count: each method is its own
 * `StorageFailure`, so the composer can name exactly what was not checked. Each
 * method makes one bounded call: no per-row reads.
 */
class PlatformMetricsRepositoryImpl implements PlatformMetricsRepositoryShape {
    deploymentsByStatus(): ReturnType<
        PlatformMetricsRepositoryShape['deploymentsByStatus']
    > {
        return Effect.gen(function* () {
            const token = yield* runtimeInternalToken({ source: 'svc-bff' })
            const clients = yield* ServiceClients
            const result = yield* clients
                .systemActorEffectFor(
                    'runtime',
                    runtimeInternalContract,
                    token
                )
                .deploymentCountsByStatus({})
            return {
                byStatus: result.byStatus,
                total: result.total,
            }
        }).pipe(
            Effect.mapError((cause) =>
                cause instanceof StorageFailure
                    ? cause
                    : new StorageFailure({ cause })
            )
        )
    }

    recentDeployments(
        limit: number
    ): ReturnType<PlatformMetricsRepositoryShape['recentDeployments']> {
        return Effect.gen(function* () {
            const token = yield* runtimeInternalToken({ source: 'svc-bff' })
            const clients = yield* ServiceClients
            const bounded = Math.min(200, Math.max(1, Math.trunc(limit)))
            const { rows } = yield* clients
                .systemActorEffectFor(
                    'runtime',
                    runtimeInternalContract,
                    token
                )
                .recentDeployments({ limit: bounded })
            return rows.map((row): RawRecentDeployment => ({
                id: row.id,
                serviceId: row.serviceId,
                serviceName: row.serviceName,
                status: row.status,
                createdAt: isoOf(row.createdAt),
                metadata: row.metadata,
            }))
        }).pipe(
            Effect.mapError((cause) =>
                cause instanceof StorageFailure
                    ? cause
                    : new StorageFailure({ cause })
            )
        )
    }

    queueCounts(): ReturnType<PlatformMetricsRepositoryShape['queueCounts']> {
        return Effect.gen(function* () {
            const token = yield* runtimeInternalToken({ source: 'svc-bff' })
            const clients = yield* ServiceClients
            const result = yield* clients
                .systemActorEffectFor(
                    'runtime',
                    runtimeInternalContract,
                    token
                )
                .deploymentQueueSummary({})
            return {
                queued: result.queued,
                claimed: result.claimed,
                running: result.running,
                dead: result.dead,
            }
        }).pipe(
            Effect.mapError((cause) =>
                cause instanceof StorageFailure
                    ? cause
                    : new StorageFailure({ cause })
            )
        )
    }

    inventoryCounts(): ReturnType<
        PlatformMetricsRepositoryShape['inventoryCounts']
    > {
        return Effect.gen(function* () {
            const token = yield* projectInternalToken({ source: 'svc-bff' })
            const clients = yield* ServiceClients
            const result = yield* clients
                .systemActorEffectFor(
                    'project',
                    projectInternalContract,
                    token
                )
                .platformInventoryCounts({})
            return {
                services: result.services,
                projects: result.projects,
                groups: result.groups,
            }
        }).pipe(
            Effect.mapError((cause) =>
                cause instanceof StorageFailure
                    ? cause
                    : new StorageFailure({ cause })
            )
        )
    }

    /**
     * Service probes over the SLO windows, grouped by service.
     *
     * Health owns the probe table, so the windows are its answer: this caller only
     * passes the clock and maps the rows to the shape the SLO model already reads.
     */
    serviceProbeSlo(
        now: Date
    ): ReturnType<PlatformMetricsRepositoryShape['serviceProbeSlo']> {
        return Effect.gen(function* () {
            const token = yield* healthInternalToken({ source: 'svc-bff' })
            const clients = yield* ServiceClients
            const { rows } = yield* clients
                .systemActorEffectFor('health', healthInternalContract, token)
                .slo({ now })
            return rows.map((row): RawServiceSlo => ({
                serviceId: row.serviceId,
                projectId: row.projectId,
                serviceName: row.serviceName,
                windows: row.windows,
            }))
        }).pipe(
            Effect.mapError((cause) =>
                cause instanceof StorageFailure
                    ? cause
                    : new StorageFailure({ cause })
            )
        )
    }

    /**
     * Finished releases over the SLO windows, grouped by project.
     *
     * Runtime owns the deployment rows and answers the window aggregates; the
     * rows carry the same project and window fields the SLO model already reads.
     */
    projectDeploymentSlo(
        now: Date
    ): ReturnType<PlatformMetricsRepositoryShape['projectDeploymentSlo']> {
        return Effect.gen(function* () {
            const token = yield* runtimeInternalToken({ source: 'svc-bff' })
            const clients = yield* ServiceClients
            const { rows } = yield* clients
                .systemActorEffectFor(
                    'runtime',
                    runtimeInternalContract,
                    token
                )
                .deploymentSlo({ now })
            return rows.map((row): RawProjectDeploymentSlo => ({
                projectId: row.projectId,
                projectName: row.projectName,
                windows: row.windows,
            }))
        }).pipe(
            Effect.mapError((cause) =>
                cause instanceof StorageFailure
                    ? cause
                    : new StorageFailure({ cause })
            )
        )
    }
}

export type PlatformMetricsRepositoryShape = {
    readonly deploymentsByStatus: () => Effect.Effect<
        RawDeploymentCounts,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly recentDeployments: (
        limit: number
    ) => Effect.Effect<
        readonly RawRecentDeployment[],
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly queueCounts: () => Effect.Effect<
        RawQueueCounts,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly inventoryCounts: () => Effect.Effect<
        RawInventoryCounts,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly serviceProbeSlo: (
        now: Date
    ) => Effect.Effect<
        readonly RawServiceSlo[],
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly projectDeploymentSlo: (
        now: Date
    ) => Effect.Effect<
        readonly RawProjectDeploymentSlo[],
        StorageFailure,
        ServiceClients | PlatformSecret
    >
}

/** A `Context.Service`, so the composer yields it and a spec provides its own rows. */
export class PlatformMetricsRepository extends Context.Service<
    PlatformMetricsRepository,
    PlatformMetricsRepositoryShape
>()('bff/PlatformMetricsRepository') {
    static readonly live = PlatformMetricsRepositoryImpl
}
