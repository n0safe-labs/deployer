/**
 * FEAT-050 — enforce `deploymentRetention`.
 *
 * The sweep reads each service's policy, keeps the newest N successful runs and
 * deletes the older terminal ones. Deleting a deployment row emits
 * `deployment.deleted` through the outbox, so the event stream is the audit
 * trail; when `keepArtifacts` is off, the run's image is removed too.
 *
 * What is NOT pruned here: uploaded zip bundles (the upload registry is
 * in-memory and owns no delete) and DNS routes (fleet owns those). Both are
 * reported as follow-ups rather than guessed at.
 */
import { Context, Effect, Option, Schedule } from 'effect'

import { DockerEngine } from '@deployer/docker'
import type { EffectHostShape } from '@deployer/nest-effect'

import { Logger } from '@nestjs/common'

import { attempt } from '../../../core/effects'
import { DeploymentRepositoryPort } from '../deployment.ports'

import {
    logRetentionCutoff,
    retentionLimit,
    selectDeploymentsToPrune,
    type DeploymentRetentionConfig,
} from './deployment-retention.policy'

export const RETENTION_SWEEP_INTERVAL_MS = 5 * 60 * 1000 // 5 minutes

export type DeploymentRetentionShape = {
    readonly runSweep: () => Effect.Effect<
        void,
        never,
        DeploymentRepositoryPort | DockerEngine
    >
}

export class DeploymentRetentionService extends Context.Service<
    DeploymentRetentionService,
    DeploymentRetentionShape
>()('runtime/DeploymentRetentionService') {
    static readonly live = class DeploymentRetentionServiceImpl implements DeploymentRetentionShape {
        runSweep(): ReturnType<DeploymentRetentionShape['runSweep']> {
            return Effect.gen(function* () {
                // ── A FORKED SWEEP MAY RUN WITHOUT THE PORT ──────────────────
                // `host.fork` runs on the app's Effect host, and a port that is
                // only provided as `useExisting` in the module graph can arrive
                // absent (or null) here. That used to crash the sweep with
                // "null is not an object (evaluating 'repository.findRetentionTargets')"
                // every five minutes. Skipping with a reason is the honest
                // behaviour: retention is best-effort, and a missing repository is
                // a wiring problem to report once, not an outage to log.
                const candidate = yield* Effect.serviceOption(
                    DeploymentRepositoryPort
                )
                const repository = candidate.pipe(
                    Option.filter((value) => value != null)
                )
                if (Option.isNone(repository)) {
                    yield* Effect.logWarning(
                        'Deployment retention skipped: no deployment repository is wired on this host'
                    )
                    return
                }
                const targets = yield* attempt(() =>
                    repository.value.findRetentionTargets()
                ).pipe(
                    Effect.catch((error) =>
                        Effect.logWarning(
                            `Deployment retention could not list services: ${String(error)}`
                        ).pipe(Effect.as([]))
                    )
                )

                for (const target of targets) {
                    const config =
                        target.deploymentRetention as DeploymentRetentionConfig | null
                    const limit = retentionLimit(config)

                    yield* Effect.gen(function* () {
                        // DEPLOY-055: log history expires on the project's `autoCleanupDays` even
                        // when the service opted out of deployment pruning — keeping a run for
                        // rollback is not keeping every line it printed.
                        const prunedLogs = yield* attempt(() =>
                            repository.value.pruneLogsOlderThan(
                                target.id,
                                logRetentionCutoff(target.projectSettings)
                            )
                        )
                        if (prunedLogs > 0) {
                            yield* Effect.logInfo(
                                `Retention: pruned ${String(prunedLogs)} old log row(s) for service ${target.id}`
                            )
                        }
                        if (limit === 0) return

                        const candidates = yield* attempt(() =>
                            repository.value.findRetentionCandidates(target.id)
                        )
                        const prunable = selectDeploymentsToPrune(
                            candidates,
                            limit
                        )

                        for (const candidate of prunable) {
                            yield* attempt(() =>
                                repository.value.delete(candidate.id)
                            )
                            if (
                                config?.keepArtifacts === false &&
                                candidate.containerImage
                            ) {
                                const docker = yield* DockerEngine
                                yield* docker.images
                                    .remove(candidate.containerImage)
                                    .pipe(
                                        Effect.catch((error) =>
                                            Effect.logWarning(
                                                `Retention: could not remove image ${candidate.containerImage}: ${String(error)}`
                                            )
                                        )
                                    )
                            }
                        }

                        if (prunable.length > 0) {
                            yield* Effect.logInfo(
                                `Retention: pruned ${String(prunable.length)} deployment(s) for service ${target.id} (keep ${String(limit)} successful)`
                            )
                        }
                    }).pipe(
                        Effect.catch((error) =>
                            Effect.logWarning(
                                `Deployment retention failed for service ${target.id}: ${String(error)}`
                            )
                        )
                    )
                }
            })
        }
    }
}

export const DEPLOYMENT_RETENTION = Symbol('runtime:deployment-retention')

const STARTUP_DELAY_MS = 15_000

/**
 * Schedules the sweep when the module is built and stops it with the application,
 * matching the preview TTL registration. The handle carries the shutdown hook Nest
 * calls on a provider instance whatever built it.
 */
export function startDeploymentRetention(
    host: EffectHostShape,
    intervalMs: number = RETENTION_SWEEP_INTERVAL_MS,
    initialDelayMs: number = STARTUP_DELAY_MS
) {
    const logger = new Logger('DeploymentRetention')
    const stop = host.fork(
        'runtime/deployment-retention',
        Effect.sleep(initialDelayMs).pipe(
            Effect.andThen(
                Effect.repeat(
                    Effect.gen(function* () {
                        const retention = yield* DeploymentRetentionService
                        yield* retention.runSweep()
                    }).pipe(
                        Effect.catch((error) =>
                            Effect.sync(() => {
                                logger.warn(
                                    `Deployment retention run failed: ${String(error)}`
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
        `Deployment retention scheduled every ${String(intervalMs / 60000)} minutes`
    )

    return {
        async onModuleDestroy(): Promise<void> {
            await stop()
        },
    }
}
