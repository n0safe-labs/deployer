import { Context, Effect } from 'effect'

import type { PlatformOperationalSummary } from '@deployer/bff-contracts'
import {
    clusterContract,
    nodesContract,
    reachabilityContract,
} from '@deployer/fleet-contracts'
import { apiKeyContract } from '@deployer/identity-contracts'
import { platformDbBackupContract } from '@deployer/runtime-contracts'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import {
    backgroundApiKey,
    isBackgroundFiber,
} from '@/clients/service-auth-context'

import {
    ALERT_DEPLOYMENT_WINDOW,
    derivePlatformAlerts,
    toApiTokenCounts,
    toBackupSummary,
    toCertificateCounts,
    toDeploymentCounts,
    toFleetCounts,
    toInventoryCounts,
    toPlatformSloSummary,
    toQueueCounts,
    type RawApiKey,
    type RawCertificate,
    type RawEngineNode,
    type RawRecentDeployment,
    type RawRegistryServer,
} from '../../platform-metrics/platform-metrics.model'
import { PlatformMetricsClientsPort } from '../../platform-metrics/platform-metrics.clients.port'
import {
    attemptSource,
    newPlatformMetricOutcomes,
    skippedSource,
} from '../../platform-metrics/platform-metrics.read-outcome'
import { PlatformMetricsRepository } from '../../repositories/platform-metrics.repository'

/**
 * The ONE warning a credential-less background fiber emits.
 *
 * A background tick has no request identity; without the provisioned key every
 * service leg answers 401 once a minute. Naming the variable and the fix keeps
 * that from looking like five unrelated outages, and the caller emits it once
 * per process instead of once per tick.
 */
export const BACKGROUND_CREDENTIAL_MISSING =
    'OBSERVABILITY_BACKGROUND_API_KEY is not set: the alert evaluator has no background identity, so the platform metric reads (nodes, engine, backups, certificates, apiTokens) are skipped as notChecked until it is provisioned by scripts/provision-observability-key.ts'

/**
 * Composes the platform's operational snapshot.
 *
 * ── WHAT THIS OWNS ──────────────────────────────────────────────────────────
 * The JOIN. Counts are read from the global tables (platform-wide, read-only),
 * while fleet, backup and certificate facts come from the services that own
 * them. No rule is re-implemented: an engine `down` is a row fleet already
 * reports, a failed backup is a runtime status, and an expiring certificate is
 * a fleet probe result.
 *
 * ── WHY EVERY SOURCE IS OPTIONAL ────────────────────────────────────────────
 * The endpoint exists so an operator can diagnose a partial outage. A dead
 * runtime must not blank the fleet counts, and a role that may not read
 * backups must still get the queue and node state. Each failure becomes a
 * named `notChecked`/`denied` source and a `null` block, never a zero.
 */
class PlatformMetricsServiceImpl {
    constructor(private warned = false) {}

    /**
     * Compose one snapshot. `nowMs` is injectable so a test can state an
     * expiry window without depending on the wall clock.
     */
    snapshot(
        nowMs: number = Date.now()
    ): Effect.Effect<
        PlatformOperationalSummary,
        never,
        PlatformMetricsClientsPort | PlatformMetricsRepository | DatabasePort
    > {
        return Effect.gen({ self: this }, function* () {
            const clients = yield* PlatformMetricsClientsPort
            const repository = yield* PlatformMetricsRepository

            // A request-context snapshot (the dashboard summary, the /metrics
            // scrape) still fans out as the caller even with no background
            // key. Only a true background fiber has no identity to use, and
            // only that case degrades: never an anonymous request.
            const degraded =
                isBackgroundFiber() && backgroundApiKey() === undefined
            if (degraded && !this.warned) {
                this.warned = true
                yield* Effect.logWarning(BACKGROUND_CREDENTIAL_MISSING)
            }

            const outcomes = newPlatformMetricOutcomes()
            const [
                deploymentCounts,
                recentDeployments,
                queueCounts,
                inventory,
                registry,
                engine,
                backups,
                certificates,
                apiKeys,
                slo,
            ] = yield* Effect.all(
                [
                    attemptSource(
                        outcomes,
                        'deployments',
                        repository.deploymentsByStatus()
                    ),
                    attemptSource(
                        outcomes,
                        'deploymentAlerts',
                        repository.recentDeployments(ALERT_DEPLOYMENT_WINDOW)
                    ),
                    attemptSource(outcomes, 'queue', repository.queueCounts()),
                    attemptSource(
                        outcomes,
                        'inventory',
                        repository.inventoryCounts()
                    ),
                    degraded
                        ? skippedSource(outcomes, 'nodes')
                        : attemptSource(
                              outcomes,
                              'nodes',
                              clients
                                  .effectFor('fleet', nodesContract)
                                  .listServers({})
                          ),
                    degraded
                        ? skippedSource(outcomes, 'engine')
                        : attemptSource(
                              outcomes,
                              'engine',
                              clients
                                  .effectFor('fleet', clusterContract)
                                  .listNodes({ includeDown: true })
                          ),
                    degraded
                        ? skippedSource(outcomes, 'backups')
                        : attemptSource(
                              outcomes,
                              'backups',
                              clients
                                  .effectFor(
                                      'runtime',
                                      platformDbBackupContract
                                  )
                                  .list({})
                          ),
                    degraded
                        ? skippedSource(outcomes, 'certificates')
                        : attemptSource(
                              outcomes,
                              'certificates',
                              clients
                                  .effectFor('fleet', reachabilityContract)
                                  .listCertificates({})
                          ),
                    degraded
                        ? skippedSource(outcomes, 'apiTokens')
                        : attemptSource(
                              outcomes,
                              'apiTokens',
                              clients
                                  .effectFor('identity', apiKeyContract)
                                  .list({})
                          ),
                    attemptSource(
                        outcomes,
                        'slo',
                        Effect.all(
                            [
                                repository.serviceProbeSlo(new Date(nowMs)),
                                repository.projectDeploymentSlo(
                                    new Date(nowMs)
                                ),
                            ] as const,
                            { concurrency: 2 }
                        ).pipe(
                            Effect.map(([serviceRows, projectRows]) =>
                                toPlatformSloSummary({
                                    services: serviceRows,
                                    projects: projectRows,
                                    now: new Date(nowMs),
                                })
                            )
                        )
                    ),
                ] as const,
                { concurrency: 6 }
            )

            const now = nowMs
            const registryRows: readonly RawRegistryServer[] | null =
                registry === null ? null : registry.items
            const engineRows: readonly RawEngineNode[] | null = engine
            const recent: readonly RawRecentDeployment[] | null =
                recentDeployments
            const certificateRows: readonly RawCertificate[] | null =
                certificates === null ? null : certificates.certificates
            const apiKeyRows: readonly RawApiKey[] | null =
                apiKeys === null ? null : apiKeys.data
            const backupSummary =
                backups === null ? null : toBackupSummary(backups)

            return {
                deployments:
                    deploymentCounts === null
                        ? null
                        : toDeploymentCounts(deploymentCounts),
                queue: queueCounts === null ? null : toQueueCounts(queueCounts),
                inventory:
                    inventory === null ? null : toInventoryCounts(inventory),
                fleet: toFleetCounts({
                    registry: registryRows,
                    engine: engineRows,
                }),
                backups: backupSummary,
                certificates:
                    certificateRows === null
                        ? null
                        : toCertificateCounts(certificateRows, now),
                apiTokens:
                    apiKeyRows === null
                        ? null
                        : toApiTokenCounts(apiKeyRows, now),
                slo,
                alerts: derivePlatformAlerts({
                    nowMs: now,
                    engine: engineRows,
                    deployments: recent,
                    backups: backupSummary,
                    certificates: certificateRows,
                    apiTokens: apiKeyRows,
                    slo,
                }),
                notChecked: [...new Set(outcomes.notChecked)],
                denied: [...new Set(outcomes.denied)],
                generatedAt: new Date(now).toISOString(),
            }
        })
    }
}

export type PlatformMetricsServiceShape = PlatformMetricsServiceImpl

/** A `Context.Service`, so both the JSON procedure and `/metrics` compose the same snapshot. */
export class PlatformMetricsService extends Context.Service<
    PlatformMetricsService,
    PlatformMetricsServiceShape
>()('bff/PlatformMetricsService') {
    static readonly live = PlatformMetricsServiceImpl
}
