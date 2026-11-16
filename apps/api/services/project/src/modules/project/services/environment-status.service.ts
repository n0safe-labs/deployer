import { Context, Effect } from 'effect'

import { ResourceNotFound } from '../domain/project.errors'
import { ProjectStore } from '../repositories/project.repository'

import { assertProjectAccess } from './project-access'

export type EnvironmentHealthStatus =
    | 'healthy'
    | 'updating'
    | 'error'
    | 'pending'
    | 'inactive'

const IN_FLIGHT = new Set(['pending', 'queued', 'building', 'deploying'])

/**
 * Derive an environment's status from what its services actually report.
 *
 * There is no health registry to ask here, so "healthy" means the latest
 * deployment of every enabled service in this environment succeeded. Any
 * in-flight deployment makes the environment `updating`; any failed one makes
 * it `error` — a status the UI can act on without inventing timestamps.
 */
export function deriveEnvironmentStatus(input: {
    isActive: boolean
    latestStatusByService: Record<string, string>
    servicesCount: number
}): { status: EnvironmentHealthStatus; healthyServicesCount: number } {
    if (!input.isActive) {
        return { status: 'inactive', healthyServicesCount: 0 }
    }
    const statuses = Object.values(input.latestStatusByService)
    const healthyServicesCount = statuses.filter(
        (status) => status === 'success'
    ).length

    if (input.servicesCount === 0) {
        return { status: 'pending', healthyServicesCount }
    }
    if (statuses.some((status) => IN_FLIGHT.has(status))) {
        return { status: 'updating', healthyServicesCount }
    }
    if (
        statuses.some(
            (status) => status === 'failed' || status === 'cancelled'
        )
    ) {
        return { status: 'error', healthyServicesCount }
    }
    if (healthyServicesCount === input.servicesCount) {
        return { status: 'healthy', healthyServicesCount }
    }
    return { status: 'pending', healthyServicesCount }
}

/** Recompute one environment from its services' latest deployments, and persist it. */
export function recomputeEnvironmentStatus(
    projectId: string,
    environmentId: string,
    requesterId: string
) {
    return Effect.gen(function* () {
        yield* assertProjectAccess(projectId, requesterId, 'read')
        const store = yield* ProjectStore
        const environment = yield* store.findEnvironmentById(environmentId)
        if (environment?.projectId !== projectId) {
            return yield* Effect.fail(
                new ResourceNotFound({
                    entity: 'Environment',
                    id: environmentId,
                })
            )
        }

        const snapshot =
            yield* store.findEnvironmentDeploymentStatuses(environmentId)
        const { status, healthyServicesCount } = deriveEnvironmentStatus({
            isActive: environment.isActive,
            latestStatusByService: snapshot.latestStatusByService,
            servicesCount: snapshot.serviceIds.length,
        })
        yield* store.updateEnvironmentStatus(environmentId, status)

        return {
            environmentId,
            environmentName: environment.name,
            status,
            servicesCount: snapshot.serviceIds.length,
            healthyServicesCount,
            lastChecked: new Date().toISOString(),
        }
    })
}

export class EnvironmentStatusServiceImpl {
    /** The current status, recomputed (the column is a cache, not the truth). */
    get(projectId: string, environmentId: string, requesterId: string) {
        return recomputeEnvironmentStatus(
            projectId,
            environmentId,
            requesterId
        ).pipe(
            Effect.map(
                ({
                    environmentId: id,
                    status,
                    servicesCount,
                    healthyServicesCount,
                    lastChecked,
                }) => ({
                    environmentId: id,
                    status,
                    servicesCount,
                    healthyServicesCount,
                    lastChecked,
                })
            )
        )
    }

    /** Every environment of a project, recomputed in one pass. */
    list(projectId: string, requesterId: string) {
        return Effect.gen(function* () {
            const store = yield* ProjectStore
            const environments = yield* store.findEnvironmentsByProject(
                projectId
            )
            const statuses = yield* Effect.all(
                environments.map((environment) =>
                    recomputeEnvironmentStatus(
                        projectId,
                        environment.id,
                        requesterId
                    )
                )
            )
            return { statuses }
        })
    }

    /** The explicit Refresh action: same computation, but a status the caller can toast. */
    refresh(projectId: string, environmentId: string, requesterId: string) {
        return recomputeEnvironmentStatus(
            projectId,
            environmentId,
            requesterId
        ).pipe(
            Effect.map(({ status, lastChecked }) => ({
                success: true,
                status,
                lastChecked,
            }))
        )
    }
}

export type EnvironmentStatusServiceShape = EnvironmentStatusServiceImpl

/** Effect key = NestJS token. */
export class EnvironmentStatusService extends Context.Service<
    EnvironmentStatusService,
    EnvironmentStatusServiceShape
>()('project/EnvironmentStatusService') {
    static readonly live: EnvironmentStatusServiceShape =
        new EnvironmentStatusServiceImpl()
}
