/**
 * DEPLOY-104 — tear down the resources a PREVIEW deployment created.
 *
 * A preview is a real deployment, so retiring it (PR closed, TTL expired,
 * operator destroyed it) must stop the runner resource, not just flip a row:
 * an inactive `preview_environments` row whose swarm service is still running
 * is a dangling container and a dangling Traefik backend. Fleet owns the
 * preview lifecycle and calls this as the system actor; the route and DNS
 * removal are fleet's own steps.
 *
 * Idempotent by construction:
 *  - an unknown deployment id answers `alreadyGone` (a retried teardown, or a
 *    deployment deleted by retention, never fails);
 *  - removing an absent swarm service/container is not an error;
 *  - `updateStatus` only moves a NON-terminal deployment, so a second pass
 *    reports `cancelled: false`.
 *
 * Scoped to a named deployment id: it never sweeps by label, so a preview can
 * only lose what it owns (ephemeral hops die with the run, isolated hops with
 * the preview).
 */
import { Context, Effect } from 'effect'

import { DockerEngine } from '@deployer/docker'

import { attempt } from '../../../core/effects'
import { DeploymentRepositoryPort } from '../deployment.ports'

export type PreviewTeardownResult = {
    deploymentId: string
    cancelled: boolean
    resourceRemoved: boolean
    alreadyGone: boolean
}

export type PreviewTeardownShape = {
    readonly teardown: (
        deploymentId: string
    ) => Effect.Effect<
        PreviewTeardownResult,
        unknown,
        DeploymentRepositoryPort | DockerEngine
    >
}

/** Tag and implementation together: the tag is the contract, `live` the one implementation. */
export class PreviewTeardownService extends Context.Service<
    PreviewTeardownService,
    PreviewTeardownShape
>()('runtime/PreviewTeardownService') {
    static readonly live = class PreviewTeardownServiceImpl implements PreviewTeardownShape {
        /**
         * Remove the runner resource for `name`. A swarm service and a plain
         * container are both tried — the deployment row does not record which
         * runner produced it. Existence is checked FIRST so a retried teardown
         * reports `resourceRemoved: false` instead of claiming a second removal.
         */
        private removeResource(
            name: string | null
        ): Effect.Effect<boolean, never, DockerEngine> {
            if (!name || name.trim().length === 0) {
                return Effect.succeed(false)
            }
            return Effect.gen(function* () {
                const docker = yield* DockerEngine
                const swarmExists = yield* docker.swarmServices
                    .inspect(name)
                    .pipe(
                        Effect.as(true),
                        Effect.catchTag('DockerNotFound', () =>
                            Effect.succeed(false)
                        ),
                        Effect.catch(() => Effect.succeed(false))
                    )
                if (swarmExists) {
                    yield* docker.swarmServices.remove(name).pipe(
                        Effect.catchTag('DockerNotFound', () => Effect.void),
                        Effect.catch((error) =>
                            Effect.logWarning(
                                `Preview teardown: swarm remove failed for ${name}: ${String(error)}`
                            )
                        )
                    )
                    return true
                }

                const containerExists = yield* docker.containers
                    .inspect(name)
                    .pipe(
                        Effect.as(true),
                        Effect.catchTag('DockerNotFound', () =>
                            Effect.succeed(false)
                        ),
                        Effect.catch(() => Effect.succeed(false))
                    )
                if (containerExists) {
                    yield* docker.containers.remove(name).pipe(
                        Effect.catchTag('DockerNotFound', () => Effect.void),
                        Effect.catch((error) =>
                            Effect.logWarning(
                                `Preview teardown: container remove failed for ${name}: ${String(error)}`
                            )
                        )
                    )
                    return true
                }

                return false
            })
        }

        teardown(
            deploymentId: string
        ): ReturnType<PreviewTeardownShape['teardown']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* DeploymentRepositoryPort
                const deployment = yield* attempt(() =>
                    repository.findById(deploymentId)
                )
                if (!deployment) {
                    return {
                        deploymentId,
                        cancelled: false,
                        resourceRemoved: false,
                        alreadyGone: true,
                    }
                }

                const resourceRemoved = yield* this.removeResource(
                    deployment.containerName
                )

                // Non-terminal deployments are stopped; a terminal one keeps its
                // outcome (updateStatus refuses to move it).
                const updated = yield* attempt(() =>
                    repository.updateStatus(deploymentId, 'cancelled', {
                        ...(deployment.metadata ?? {}),
                        cancelReason: 'preview_teardown',
                        cancelledAt: new Date(),
                    })
                )

                if (updated) {
                    yield* Effect.logInfo(
                        `Preview deployment ${deploymentId} cancelled (resourceRemoved=${String(resourceRemoved)})`
                    )
                }

                return {
                    deploymentId,
                    cancelled: updated !== null,
                    resourceRemoved,
                    alreadyGone: false,
                }
            })
        }
    }
}
