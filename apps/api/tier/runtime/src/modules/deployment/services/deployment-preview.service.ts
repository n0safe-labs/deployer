import { Context, Effect } from 'effect'

import type { PlatformRole } from '@deployer/auth'
import { DockerEngine } from '@deployer/docker'
import { TraefikConfigRefresher } from '@deployer/shared/core/modules/traefik/services/traefik-config-refresher/traefik-config-refresher.service'

import { RuntimeConflict, RuntimeNotFound } from '../../../core/runtime.errors'
import { DeploymentRepositoryPort } from '../ports/deployment.ports'

import { DeploymentService, type DeploymentServiceShape } from './deployment/deployment.service'

/**
 * Preview sleep/wake — scale a long-running preview to zero containers and
 * replay its sealed release when it is needed again.
 *
 * Sleep stops and removes the containers the deployment recorded, then marks the
 * deployment row `metadata.previewSleep`. The image, manifest and environment
 * are untouched, so wake is the existing no-build rollback path: it creates a
 * NEW deployment that replays the same artifact. Nothing is rebuilt.
 */
export type DeploymentPreviewSleepOutcome = {
    readonly deploymentId: string
    readonly sleeping: boolean
    readonly stopped: number
}

export type DeploymentPreviewWakeOutcome = {
    readonly deploymentId: string
    readonly status: string
    readonly message: string
}

type RequirementsOf<T> =
    T extends Effect.Effect<unknown, unknown, infer R> ? R : never

export type DeploymentPreviewRequirements =
    | DeploymentService
    | DeploymentRepositoryPort
    | DockerEngine
    | TraefikConfigRefresher
    | RequirementsOf<
          ReturnType<DeploymentServiceShape['assertServiceWriteAccess']>
      >
    | RequirementsOf<
          ReturnType<DeploymentServiceShape['rollbackDeployment']>
      >

export type DeploymentPreviewShape = {
    readonly sleep: (
        deploymentId: string,
        requesterId: string,
        actorPlatformRole: PlatformRole | null
    ) => Effect.Effect<
        DeploymentPreviewSleepOutcome,
        unknown,
        DeploymentPreviewRequirements
    >
    readonly wake: (
        deploymentId: string,
        requesterId: string | null,
        actorPlatformRole: PlatformRole | null
    ) => Effect.Effect<
        DeploymentPreviewWakeOutcome,
        unknown,
        DeploymentPreviewRequirements
    >
}

function isSleeping(metadata: Record<string, unknown> | null): boolean {
    const state = metadata?.previewSleep
    return typeof state === 'object' && state !== null
}

export class DeploymentPreviewService extends Context.Service<
    DeploymentPreviewService,
    DeploymentPreviewShape
>()('runtime/DeploymentPreviewService') {
    static readonly live = class DeploymentPreviewServiceImpl implements DeploymentPreviewShape {
        sleep(
            deploymentId: string,
            requesterId: string,
            actorPlatformRole: PlatformRole | null
        ): ReturnType<DeploymentPreviewShape['sleep']> {
            return Effect.gen(function* () {
                const deployments = yield* DeploymentService
                const repository = yield* DeploymentRepositoryPort
                const docker = yield* DockerEngine

                const deployment = yield* repository.findById(deploymentId)
                if (deployment === null) {
                    return yield* new RuntimeNotFound({
                        reason: `Deployment '${deploymentId}' does not exist`,
                    })
                }
                yield* deployments.assertServiceWriteAccess(
                    deployment.serviceId,
                    requesterId,
                    actorPlatformRole
                )
                if (deployment.status !== 'success') {
                    return yield* new RuntimeConflict({
                        reason: `Only a successful deployment can be slept; '${deploymentId}' is ${deployment.status}`,
                    })
                }
                if (isSleeping(deployment.metadata)) {
                    return {
                        deploymentId,
                        sleeping: true,
                        stopped: 0,
                    }
                }

                // Stop by deployment label, not by the recorded name: a pod or a
                // multi-replica release has several containers.
                yield* docker.containers.stopByDeployment(deploymentId)
                const remaining =
                    yield* docker.containers.listByDeployment(deploymentId)
                let stopped = 0
                for (const container of remaining) {
                    yield* docker.containers
                        .remove(container.id)
                        .pipe(Effect.ignore)
                    stopped += 1
                }

                yield* repository.setPreviewSleep(deploymentId, {
                    at: new Date().toISOString(),
                    image: deployment.containerImage,
                    containerName: deployment.containerName,
                    port: null,
                })
                // The lane now points at the wake page instead of the removed
                // container; publish it now rather than waiting for a sweep.
                const refresher = yield* TraefikConfigRefresher
                refresher.refresh()
                return {
                    deploymentId,
                    sleeping: true,
                    stopped,
                }
            })
        }

        wake(
            deploymentId: string,
            requesterId: string | null,
            actorPlatformRole: PlatformRole | null
        ): ReturnType<DeploymentPreviewShape['wake']> {
            return Effect.gen(function* () {
                const deployments = yield* DeploymentService
                const repository = yield* DeploymentRepositoryPort

                const deployment = yield* repository.findById(deploymentId)
                if (deployment === null) {
                    return yield* new RuntimeNotFound({
                        reason: `Deployment '${deploymentId}' does not exist`,
                    })
                }
                if (!isSleeping(deployment.metadata)) {
                    return yield* new RuntimeConflict({
                        reason: `Deployment '${deploymentId}' is not asleep`,
                    })
                }

                // A rollback to the same deployment replays its sealed manifest
                // and image; no build runs and the new release owns the route.
                const replayed = yield* deployments.rollbackDeployment(
                    deploymentId,
                    deploymentId,
                    requesterId,
                    'Preview wake',
                    actorPlatformRole
                )
                // The mark stays on the old deployment until the replay
                // succeeds: the preview lane must keep serving the starting
                // page while the new container is being created.
                return {
                    deploymentId: replayed.id,
                    status: replayed.status,
                    message:
                        'Preview wake queued; it replays the last successful image without rebuilding.',
                }
            })
        }
    }
}
