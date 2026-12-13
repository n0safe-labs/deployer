/**
 * FEAT-052 — zombie container / orphan service reconciler.
 *
 * A resource is orphaned when it carries this platform's deployment labels but
 * its `deployer.deployment_id` no longer has a row. `dryRun` reports without
 * removing, which is what the manual procedure defaults to. DNS routes are not
 * touched here: they belong to fleet's domain module.
 */
import { Logger } from '@nestjs/common'
import { Context, Effect, Schedule } from 'effect'

import type { DockerodeServiceSummary } from '@deployer/contracts-entities'
import { DockerEngine } from '@deployer/docker'
import type { EffectHostShape } from '@deployer/nest-effect'

import { attempt } from '@deployer/shared/core/utils/effects'
import { DeploymentRepositoryPort } from '../../ports/deployment.ports'

import {
    selectOrphans,
    toManagedResource,
    type ManagedResource,
} from '../orphan-resource/orphan-resource.policy'

import type Docker from 'dockerode'

export const ORPHAN_RECONCILE_INTERVAL_MS = 6 * 60 * 60 * 1000 // 6 hours

export type OrphanReconciliationResult = {
    dryRun: boolean
    orphanedContainers: string[]
    orphanedServices: string[]
    removed: string[]
}

export type OrphanReconciliationShape = {
    readonly reconcile: (options?: {
        dryRun?: boolean
    }) => Effect.Effect<
        OrphanReconciliationResult,
        unknown,
        DeploymentRepositoryPort | DockerEngine
    >
}

export class OrphanReconciliationService extends Context.Service<
    OrphanReconciliationService,
    OrphanReconciliationShape
>()('runtime/OrphanReconciliationService') {
    static readonly live = class OrphanReconciliationServiceImpl implements OrphanReconciliationShape {
        reconcile(
            options: { dryRun?: boolean } = {}
        ): ReturnType<OrphanReconciliationShape['reconcile']> {
            return Effect.gen(function* () {
                const dryRun = options.dryRun ?? false
                const repository = yield* DeploymentRepositoryPort
                const docker = yield* DockerEngine

                const containers = yield* docker.containers
                    .list({ all: true })
                    .pipe(
                        Effect.catch(() =>
                            Effect.succeed([] as Docker.ContainerInfo[])
                        ),
                        Effect.map((rows) =>
                            rows
                                .map((container) =>
                                    toManagedResource({
                                        name:
                                            container.Names[0]?.replace(
                                                /^\//,
                                                ''
                                            ) ?? container.Id,
                                        labels: container.Labels,
                                    })
                                )
                                .filter(
                                    (item): item is ManagedResource =>
                                        item !== null
                                )
                        )
                    )

                const services = yield* docker.swarmServices.list().pipe(
                    Effect.catch(() =>
                        Effect.succeed([] as DockerodeServiceSummary[])
                    ),
                    Effect.map((rows) =>
                        rows
                            .map((service) =>
                                toManagedResource({
                                    name: service.ID ?? service.Spec.Name,
                                    labels: service.Spec.Labels,
                                })
                            )
                            .filter(
                                (item): item is ManagedResource => item !== null
                            )
                    )
                )

                const candidates = [...containers, ...services]
                const known = yield* attempt(() =>
                    repository.findExistingDeploymentIds(
                        candidates.flatMap((candidate) =>
                            candidate.deploymentId
                                ? [candidate.deploymentId]
                                : []
                        )
                    )
                )
                const orphans = selectOrphans(candidates, known)
                const orphanNames = new Set(
                    orphans.map((orphan) => orphan.name)
                )
                const orphanedContainers = containers
                    .filter((container) => orphanNames.has(container.name))
                    .map((container) => container.name)
                const orphanedServices = services
                    .filter((service) => orphanNames.has(service.name))
                    .map((service) => service.name)

                if (dryRun) {
                    return {
                        dryRun,
                        orphanedContainers,
                        orphanedServices,
                        removed: [],
                    }
                }

                const removed: string[] = []
                for (const container of orphanedContainers) {
                    yield* docker.containers.removeIfExists(container).pipe(
                        Effect.tap(() =>
                            Effect.sync(() => {
                                removed.push(container)
                            })
                        ),
                        Effect.catch((error) =>
                            Effect.logWarning(
                                `Orphan reconcile: could not remove container ${container}: ${String(error)}`
                            )
                        )
                    )
                }
                for (const service of orphanedServices) {
                    yield* docker.swarmServices.remove(service).pipe(
                        Effect.tap(() =>
                            Effect.sync(() => {
                                removed.push(service)
                            })
                        ),
                        Effect.catch((error) =>
                            Effect.logWarning(
                                `Orphan reconcile: could not remove service ${service}: ${String(error)}`
                            )
                        )
                    )
                }

                if (removed.length > 0) {
                    yield* Effect.logInfo(
                        `Orphan reconcile: removed ${String(removed.length)} unclaimed resource(s)`
                    )
                }

                return {
                    dryRun,
                    orphanedContainers,
                    orphanedServices,
                    removed,
                }
            })
        }
    }
}

export const ORPHAN_RECONCILIATION = Symbol('runtime:orphan-reconciliation')

const STARTUP_DELAY_MS = 30_000

export function startOrphanReconciliation(
    host: EffectHostShape,
    intervalMs: number = ORPHAN_RECONCILE_INTERVAL_MS,
    initialDelayMs: number = STARTUP_DELAY_MS
) {
    const logger = new Logger('OrphanReconciliation')
    const stop = host.fork(
        'runtime/orphan-reconciliation',
        Effect.sleep(initialDelayMs).pipe(
            Effect.andThen(
                Effect.repeat(
                    Effect.gen(function* () {
                        const reconciler = yield* OrphanReconciliationService
                        yield* reconciler.reconcile({ dryRun: false })
                    }).pipe(
                        Effect.catch((error) =>
                            Effect.sync(() => {
                                logger.warn(
                                    `Orphan reconciliation run failed: ${String(error)}`
                                )
                            })
                        )
                    ),
                    Schedule.spaced(intervalMs)
                )
            )
        )
    )
    logger.log(
        `Orphan reconciliation scheduled every ${String(intervalMs / 3_600_000)} hours`
    )

    return {
        async onModuleDestroy(): Promise<void> {
            await stop()
        },
    }
}
