import { Context, Effect } from 'effect'

import type {
    PlatformMetricSource,
    PlatformOperationalSummary,
} from '@deployer/bff-contracts'
import {
    clusterContract,
    nodesContract,
    reachabilityContract,
} from '@deployer/fleet-contracts'
import { apiKeyContract } from '@deployer/identity-contracts'
import { platformDbBackupContract } from '@deployer/runtime-contracts'
import type { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import {
    backgroundApiKey,
    backgroundCredentialState,
    isBackgroundFiber,
} from '@deployer/shared/core/modules/auth/service-auth/service-auth-context'
import type { ServiceClients } from '@deployer/shared/server'

import { PlatformMetricsClientsPort } from '../../domain/platform-metrics.clients.port'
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
} from '../../domain/platform-metrics.model'
import {
    attemptSource,
    newPlatformMetricOutcomes,
    skippedSource,
    type PlatformMetricFailure,
} from '../../domain/platform-metrics.read-outcome'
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

/** The warning prefix when a configured background key is rejected by a service. */
export const BACKGROUND_CREDENTIAL_REFUSED =
    'OBSERVABILITY_BACKGROUND_API_KEY is set but invalid/refused'

const SERVICE_METRIC_SOURCES: ReadonlySet<PlatformMetricSource> = new Set([
    'nodes',
    'engine',
    'backups',
    'certificates',
    'apiTokens',
])

function redact(text: string): string {
    const key = backgroundApiKey()
    return key === undefined || key === ''
        ? text
        : text.replaceAll(key, '[redacted]')
}

function summarizeFailures(
    failures: readonly PlatformMetricFailure[]
): string {
    return failures
        .map((failure) => `${failure.source} (${redact(failure.reason)})`)
        .join('; ')
}

function missingCredentialWarning(
    failures: readonly PlatformMetricFailure[]
): string {
    if (failures.length === 0) return BACKGROUND_CREDENTIAL_MISSING
    return `${BACKGROUND_CREDENTIAL_MISSING}; also failed: ${summarizeFailures(failures)}`
}

function refusedCredentialWarning(
    refusals: readonly PlatformMetricFailure[],
    failures: readonly PlatformMetricFailure[]
): string {
    const sources = [...new Set(refusals.map((failure) => failure.source))].join(
        ', '
    )
    const reasons = summarizeFailures(refusals)
    const otherFailures = failures.filter(
        (failure) =>
            !failure.credentialRefusal ||
            !SERVICE_METRIC_SOURCES.has(failure.source)
    )
    const other =
        otherFailures.length === 0
            ? ''
            : `; other failed sources: ${summarizeFailures(otherFailures)}`
    return `${BACKGROUND_CREDENTIAL_REFUSED}: ${sources} rejected the key (${reasons}). Provision or rotate a valid key with scripts/provision-observability-key.ts, update .env.local and recreate the BFF${other}`
}

function sourceFailuresWarning(
    failures: readonly PlatformMetricFailure[]
): string {
    return `Platform metric sources not read: ${summarizeFailures(failures)}. If this is a background credential failure, provision or rotate OBSERVABILITY_BACKGROUND_API_KEY with scripts/provision-observability-key.ts.`
}

type CredentialWarningState = 'ok' | 'missing' | `refused:${string}`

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
    constructor(
        private credentialState: CredentialWarningState = 'ok',
        private failureSignature = ''
    ) {}

    /**
     * Compose one snapshot. `nowMs` is injectable so a test can state an
     * expiry window without depending on the wall clock.
     */
    snapshot(
        nowMs: number = Date.now()
    ): Effect.Effect<
        PlatformOperationalSummary,
        never,
        | PlatformMetricsClientsPort
        | PlatformMetricsRepository
        | PlatformSecret
        | ServiceClients
    > {
        return Effect.gen({ self: this }, function* () {
            const clients = yield* PlatformMetricsClientsPort
            const repository = yield* PlatformMetricsRepository

            // A request-context snapshot (the dashboard summary, the /metrics
            // scrape) still fans out as the caller even with no background
            // key. Only a true background fiber has no identity to use, and
            // only that case degrades: never an anonymous request.
            const background = isBackgroundFiber()
            const credentialState = backgroundCredentialState()
            const keyConfigured = credentialState !== 'unset'
            const backgroundCredential = background && keyConfigured
            const degraded = background && !keyConfigured
            const serviceSourceOptions = { backgroundCredential }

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
                                  .bindEffect('fleet', nodesContract)
                                  .listServers({}),
                              serviceSourceOptions
                          ),
                    degraded
                        ? skippedSource(outcomes, 'engine')
                        : attemptSource(
                              outcomes,
                              'engine',
                              clients
                                  .bindEffect('fleet', clusterContract)
                                  .listNodes({ includeDown: true }),
                              serviceSourceOptions
                          ),
                    degraded
                        ? skippedSource(outcomes, 'backups')
                        : attemptSource(
                              outcomes,
                              'backups',
                              clients
                                  .bindEffect(
                                      'runtime',
                                      platformDbBackupContract
                                  )
                                  .list({}),
                              serviceSourceOptions
                          ),
                    degraded
                        ? skippedSource(outcomes, 'certificates')
                        : attemptSource(
                              outcomes,
                              'certificates',
                              clients
                                  .bindEffect('fleet', reachabilityContract)
                                  .listCertificates({}),
                              serviceSourceOptions
                          ),
                    degraded
                        ? skippedSource(outcomes, 'apiTokens')
                        : attemptSource(
                              outcomes,
                              'apiTokens',
                              clients
                                  .bindEffect('identity', apiKeyContract)
                                  .list({}),
                              serviceSourceOptions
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

            const failures = outcomes.failures
            const refusalFailures = backgroundCredential
                ? failures.filter(
                      (failure) =>
                          failure.credentialRefusal &&
                          SERVICE_METRIC_SOURCES.has(failure.source)
                  )
                : []
            const credentialRefused = refusalFailures.length > 0
            const failureSignature = failures
                .map(
                    (failure) =>
                        `${failure.source}:${String(failure.denied)}:${String(failure.credentialRefusal)}`
                )
                .sort()
                .join(',')
            let warning: string | null = null
            if (background) {
                const nextCredential: CredentialWarningState = degraded
                    ? 'missing'
                    : credentialRefused
                      ? `refused:${credentialState.slice('set:'.length)}`
                      : 'ok'
                const changed = nextCredential !== this.credentialState
                if (changed && nextCredential !== 'ok') {
                    warning =
                        nextCredential === 'missing'
                            ? missingCredentialWarning(failures)
                            : refusedCredentialWarning(
                                  refusalFailures,
                                  failures
                              )
                } else if (
                    nextCredential === 'ok' &&
                    failures.length > 0 &&
                    failureSignature !== this.failureSignature
                ) {
                    warning = sourceFailuresWarning(failures)
                }
                this.credentialState = nextCredential
            } else if (
                failures.length > 0 &&
                failureSignature !== this.failureSignature
            ) {
                warning = sourceFailuresWarning(failures)
            }
            this.failureSignature = failureSignature
            if (warning !== null) yield* Effect.logWarning(warning)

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
