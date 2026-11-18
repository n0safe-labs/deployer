import { Cause, Context, Effect, Schedule } from 'effect'

import { DockerEngine } from '@deployer/docker'
import type { ServiceLifecycleShape } from '@deployer/nest-effect'
import type { GitServiceShape } from '@deployer/shared/core/modules/git/git/services/git.service'
import type { SwarmClusterShape } from '@deployer/swarm'

import { attempt } from '../../../core/effects'

import type { DeploymentQueueLifecycleShape } from './deployment-queue-lifecycle.service'
import type { OrphanedDeploymentsPort } from '../deployment.ports'
import type { DeploymentRow } from '../repositories/deployment.repository'

const RECONCILE_START_DELAY = '3 seconds'
const ORPHAN_SCAN_LIMIT = 500
const HEALTH_PROBE_TIMEOUT_MS = 5_000

/** DEPLOY-078: how stale a non-terminal row must be before the periodic sweep settles it. */
const ZOMBIE_DEPLOYMENT_DEADLINE_MS = 30 * 60 * 1000
/** DEPLOY-078: how often that sweep runs. */
const ZOMBIE_SWEEP_INTERVAL_MS = 5 * 60 * 1000

/**
 * DEPLOY-016: every status a restarted process can strand. `success`/`failed`/`cancelled` are terminal and are
 * never touched; a row in any of these four has no live queue job after a crash.
 */
const NON_TERMINAL_STATUSES = [
    'pending',
    'queued',
    'building',
    'deploying',
] as const

/**
 * W-Queue (Q3) — startup reconciliation of orphaned non-terminal deployments.
 *
 * On boot, every `pending`/`queued`/`building`/`deploying` row with no live queue job is settled:
 *
 *   - a row whose Swarm service is still alive is ADOPTED as `success`, but only after the health gate passes
 *     (an HTTP probe of its `healthCheckUrl` when one is recorded). A surviving service that fails the probe is
 *     `failed`, never silently adopted.
 *   - every other row is marked `failed` with a reason naming its status and a log row.
 *
 * Re-execution is NOT attempted: the deployment row does not persist the queue-job payload on its own, so a
 * `queued` row with no job has no plan left to re-enqueue. Failing truthfully beats a silently degraded rerun;
 * the operator resumes through `retryDeployment`, which now copies the original job's persisted plan
 * (DEPLOY-004; environment values are resolved when the workload starts, DEPLOY-023).
 */
// The reconciliation asks the swarm whether a deployment's service survived, and the swarm shape
// yields `DockerEngine`, so the lifecycle and the public member both carry it.
export type DeploymentQueueReconciliationShape =
    ServiceLifecycleShape<DockerEngine> & {
        /**
         * Settle every orphaned non-terminal deployment row (failed, or adopted when its Swarm service is alive
         * and healthy). `olderThanMs` narrows the scan to rows whose last transition is at least that old — the
         * periodic zombie sweep uses it, the boot pass does not. Resolves to the ids of reconciled deployments;
         * fails with whatever the repository refused.
         */
        readonly reconcileOrphanedInFlightDeployments: (options?: {
            olderThanMs?: number
        }) => Effect.Effect<string[], unknown, DockerEngine>
    }

/** The health gate: a 2xx answer, an empty URL (nothing recorded to probe) counts as healthy. */
const probesHealthy = (url: string | null): Effect.Effect<boolean> =>
    Effect.promise(async () => {
        if (!url) return true
        try {
            const response = await fetch(url, {
                signal: AbortSignal.timeout(HEALTH_PROBE_TIMEOUT_MS),
            })
            return response.status >= 200 && response.status < 300
        } catch {
            return false
        }
    })

/**
 * W-Queue (Q3) — startup reconciliation of orphaned non-terminal deployments.
 *
 * The repository, the queue and the optional swarm are constructor arguments: the lifecycle hooks have an
 * empty requirement channel, so they cannot yield them; the public member yields `DockerEngine` itself
 * because the swarm shape's methods do.
 */
export class DeploymentQueueReconciliationImpl implements DeploymentQueueReconciliationShape {
    constructor(
        private readonly deployments: Context.Service.Shape<
            typeof OrphanedDeploymentsPort
        >,
        private readonly queue: Pick<
            DeploymentQueueLifecycleShape,
            'hasLiveJobForDeployment'
        >,
        /** SW-026: swarm-aware adoption — when the engine already owns the service (deployer.deployment_id
         *  label match), a crash that wiped the queue must adopt the deployment as success, not fail it.
         *  Absent when swarm is off. */
        private readonly swarm?:
            | Pick<
                  SwarmClusterShape,
                  'assertClusterReady' | 'listSwarmServicesForDeployment'
              >
            | undefined,
        /**
         * DEPLOY-040: a crash or a timeout leaves the checkout on disk, and the reconciler is the only thing
         * that settles those rows. Absent only in specs.
         */
        private readonly git?:
            Pick<GitServiceShape, 'cleanupDeployment'> | undefined
    ) {}

    /** DEPLOY-040: remove the settled deployment's checkout; a failure is logged, never raised. */
    private cleanupWorkspace(deploymentId: string): Effect.Effect<void> {
        const git = this.git
        return git === undefined
            ? Effect.void
            : git
                  .cleanupDeployment(deploymentId)
                  .pipe(
                      Effect.catchCause((cause) =>
                          Effect.logWarning(
                              `Workspace cleanup failed for reconciled deployment '${deploymentId}': ${Cause.pretty(cause)}`
                          )
                      )
                  )
    }

    /**
     * True when a live Swarm service carries the `deployer.deployment_id` label for the given deployment.
     * False when swarm is disabled, the engine is not in a cluster, or no matching service exists.
     */
    private hasLiveSwarmService(
        deploymentId: string
    ): Effect.Effect<boolean, never, DockerEngine> {
        const swarm = this.swarm
        return swarm === undefined
            ? Effect.succeed(false)
            : Effect.gen(function* () {
                  yield* swarm.assertClusterReady()
                  const services =
                      yield* swarm.listSwarmServicesForDeployment(deploymentId)
                  return services.length > 0
              }).pipe(Effect.catch(() => Effect.succeed(false)))
    }

    /** DEPLOY-016: only the four non-terminal statuses are scanned; one query per status keeps the port simple. */
    private findNonTerminal(): Effect.Effect<DeploymentRow[], unknown> {
        return Effect.gen({ self: this }, function* () {
            const rows: DeploymentRow[] = []
            for (const status of NON_TERMINAL_STATUSES) {
                const page = yield* attempt(() =>
                    this.deployments.findMany({
                        limit: ORPHAN_SCAN_LIMIT,
                        offset: 0,
                        sortBy: 'createdAt',
                        sortDirection: 'asc',
                        filter: {
                            status: { operator: 'eq', value: status },
                        },
                    })
                )
                rows.push(...(page.data as unknown as DeploymentRow[]))
            }
            return rows
        })
    }

    reconcileOrphanedInFlightDeployments(
        options: { olderThanMs?: number } = {}
    ): ReturnType<
        DeploymentQueueReconciliationShape['reconcileOrphanedInFlightDeployments']
    > {
        return Effect.gen({ self: this }, function* () {
            const reconciled: string[] = []
            const staleBefore =
                options.olderThanMs === undefined
                    ? null
                    : Date.now() - options.olderThanMs

            for (const deployment of yield* this.findNonTerminal()) {
                // DEPLOY-078: the periodic sweep only touches rows stuck past the
                // deadline, so a build that just moved a phase is never raced.
                if (
                    staleBefore !== null &&
                    new Date(deployment.updatedAt).getTime() >= staleBefore
                ) {
                    continue
                }

                // Skip if a queue job for this deployment is somehow still alive
                // (e.g. test harnesses or a sibling process) — only reconcile rows
                // with NO live queue job, so we never fail an actively-running build.
                if (yield* this.queue.hasLiveJobForDeployment(deployment.id)) {
                    continue
                }

                // SW-026 + DEPLOY-016: adopt deployments whose Swarm service survived
                // the crash (engine owns the desired state — the platform only lost the
                // job, not the service), but only after the health gate passes.
                if (yield* this.hasLiveSwarmService(deployment.id)) {
                    if (yield* probesHealthy(deployment.healthCheckUrl)) {
                        yield* attempt(() =>
                            this.deployments.updateStatus(
                                deployment.id,
                                'success',
                                {
                                    ...(deployment.metadata ?? {}),
                                    swarmAdoptedAt: new Date().toISOString(),
                                    swarmAdoptedReason:
                                        'Swarm service discovered alive and healthy after restart; deployment adopted rather than failed.',
                                } as DeploymentRow['metadata']
                            )
                        )

                        yield* attempt(() =>
                            this.deployments.insertLog(deployment.id, {
                                level: 'info',
                                message:
                                    'Deployment adopted: Swarm service still running and healthy after restart; engine owns the convergence.',
                                phase: 'success',
                                step: 'startup_reconcile',
                                stage: 'deploy',
                                correlationId: deployment.id,
                                metadata: {
                                    structured: true,
                                    reason: 'startup_reconcile_adopt',
                                    healthCheckUrl: deployment.healthCheckUrl,
                                },
                            })
                        )

                        yield* Effect.logInfo(
                            `Reconciled orphaned deployment '${deployment.id}' (status ${deployment.status} → success, swarm service alive and healthy)`
                        )
                        yield* this.cleanupWorkspace(deployment.id)
                        reconciled.push(deployment.id)
                        continue
                    }

                    yield* attempt(() =>
                        this.deployments.updateStatus(deployment.id, 'failed', {
                            ...(deployment.metadata ?? {}),
                            crashReconciledAt: new Date().toISOString(),
                            crashReconciledReason:
                                'Swarm service survived the restart but failed its health gate; not adopted.',
                        } as DeploymentRow['metadata'])
                    )

                    yield* attempt(() =>
                        this.deployments.insertLog(deployment.id, {
                            level: 'error',
                            message:
                                'Deployment reconciled as failed: its Swarm service survived the restart but did not pass the health gate.',
                            phase: 'failed',
                            step: 'startup_reconcile',
                            stage: 'health',
                            correlationId: deployment.id,
                            metadata: {
                                structured: true,
                                reason: 'startup_reconcile_unhealthy',
                                healthCheckUrl: deployment.healthCheckUrl,
                            },
                        })
                    )

                    yield* Effect.logWarning(
                        `Reconciled orphaned deployment '${deployment.id}' (status ${deployment.status} → failed, swarm service alive but unhealthy)`
                    )
                    yield* this.cleanupWorkspace(deployment.id)
                    reconciled.push(deployment.id)
                    continue
                }

                const reason =
                    deployment.status === 'pending' ||
                    deployment.status === 'queued'
                        ? `API restarted while the deployment was '${deployment.status}' and no queue job exists for it; there is no persisted plan left to re-enqueue. Retry to re-run with a complete payload.`
                        : `API restarted while the deployment was '${deployment.status}'; the in-flight execution was lost. Use retry to re-run with a complete payload.`

                yield* attempt(() =>
                    this.deployments.updateStatus(deployment.id, 'failed', {
                        ...(deployment.metadata ?? {}),
                        crashReconciledAt: new Date().toISOString(),
                        crashReconciledReason: reason,
                    } as DeploymentRow['metadata'])
                )

                yield* attempt(() =>
                    this.deployments.insertLog(deployment.id, {
                        level: 'error',
                        message: `Deployment reconciled as failed: ${reason}`,
                        phase: 'failed',
                        step: 'startup_reconcile',
                        stage:
                            deployment.status === 'queued' ||
                            deployment.status === 'pending'
                                ? 'queue'
                                : 'deploy',
                        correlationId: deployment.id,
                        metadata: {
                            structured: true,
                            reason: 'startup_reconcile_crash',
                            reconciledStatus: deployment.status,
                        },
                    })
                )

                yield* Effect.logWarning(
                    `Reconciled orphaned deployment '${deployment.id}' (status ${deployment.status} → failed after crash)`
                )
                yield* this.cleanupWorkspace(deployment.id)
                reconciled.push(deployment.id)
            }

            if (reconciled.length > 0) {
                yield* Effect.logInfo(
                    `Startup reconciliation: marked ${String(reconciled.length)} orphaned deployment(s) as failed/adopted`
                )
            }

            return reconciled
        })
    }

    // One pass shortly after boot, once the queue's own sweep has had the chance to announce live jobs, then a
    // periodic DEPLOY-078 sweep limited to rows stuck past the deadline: a row whose worker died while the process
    // stayed up (lost fiber, killed container, dropped job) never reaches a restart and would otherwise sit
    // non-terminal forever. Each pass swallows its own failure so one bad scan does not end the loop.
    run(): Effect.Effect<void, unknown, DockerEngine> {
        const settleStale = this.reconcileOrphanedInFlightDeployments({
            olderThanMs: ZOMBIE_DEPLOYMENT_DEADLINE_MS,
        }).pipe(
            Effect.catchCause((cause) =>
                Effect.logWarning(
                    `Zombie deployment sweep failed: ${Cause.pretty(cause)}`
                )
            )
        )
        const bootPass = this.reconcileOrphanedInFlightDeployments().pipe(
            Effect.catchCause((cause) =>
                Effect.logError(
                    `Failed to reconcile orphaned deployments: ${Cause.pretty(cause)}`
                )
            )
        )

        return Effect.sleep(RECONCILE_START_DELAY).pipe(
            Effect.andThen(bootPass),
            Effect.andThen(
                settleStale.pipe(
                    Effect.repeat(Schedule.spaced(ZOMBIE_SWEEP_INTERVAL_MS))
                )
            ),
            Effect.asVoid
        )
    }
}

export class DeploymentQueueReconciliation extends Context.Service<
    DeploymentQueueReconciliation,
    DeploymentQueueReconciliationShape
>()('runtime/DeploymentQueueReconciliation') {
    static readonly live = DeploymentQueueReconciliationImpl
}
