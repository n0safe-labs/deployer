import { desc, eq, inArray, lt, sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    healthCheckJobs,
    healthChecks,
    serviceHealthConfigs,
} from '@deployer/schema/global/health/health'
import {
    DatabasePort,
    StorageFailure,
    storage,
} from '@deployer/shared/core/modules/database/storage'
import {
    PeerReads,
    projectInternalReadsContract,
    requirePeerReads,
    runtimeInternalReadsContract,
} from '@deployer/shared/core/modules/peer-reads/index'

import {
    nextRun,
    probeConfigSnapshot,
    SERVICE_HEALTH_DEFAULT_BATCH_SIZE,
    SERVICE_HEALTH_DEFAULT_INTERVAL_SECONDS,
    SERVICE_HEALTH_DEFAULT_JOB_TIMEOUT_SECONDS,
    SERVICE_HEALTH_DEFAULT_RETRIES,
    SERVICE_HEALTH_DEFAULT_START_PERIOD_SECONDS,
    SERVICE_HEALTH_DEFAULT_TIMEOUT_SECONDS,
    SERVICE_HEALTH_JOB_CRON,
    SERVICE_HEALTH_MAX_SERVICES,
    type ServiceHealthProbeDeclaration,
    type ServiceHealthStatus,
} from '../service-health.model'

/**
 * The probe runner's storage boundary.
 *
 * ── WHAT THIS OWNS ──────────────────────────────────────────────────────────
 * The three health tables (owned by health in the schema registry): the check history,
 * the per-service alert/config row and the durable sweep ledger. Queries are bounded —
 * one sweep reads at most `SERVICE_HEALTH_MAX_SERVICES` active services and passes the
 * resulting ids to every follow-up query, so a large tenant cannot turn one tick into an
 * unbounded scan.
 *
 * ── WHY `ensureConfig` NEVER UPDATES ────────────────────────────────────────
 * The row's switch and alert fields belong to whoever edits them (`alertOnFailure`,
 * `alertWebhookUrl`, the cadence). The sweep reads them to decide whether it publishes
 * a transition and what `alertConfig` rides on it; `ON CONFLICT DO NOTHING` mirrors the
 * declared probe once and never overwrites an operator's later decision.
 */

/** One active service and its declared (container-local) probe fields. */
export type ServiceHealthServiceRow = {
    readonly id: string
    readonly projectId: string
    readonly name: string
    /** The service's primary container port, used when no dedicated probe port is set. */
    readonly port: number | null
    readonly healthCheckPath: string | null
    readonly healthCheckInterval: number | null
    readonly healthCheckTimeout: number | null
    readonly healthCheckRetries: number | null
    readonly healthCheckMethod: string | null
    readonly healthCheckScheme: string | null
    readonly healthCheckHost: string | null
    readonly healthCheckPort: number | null
    readonly healthCheckStartPeriod: number | null
    readonly healthCheckExpectedStatus: number | null
    readonly healthCheckExpectedText: string | null
    readonly healthCheckCommand: string | null
}

/** The config fields the sweep actually reads. */
export type ServiceHealthConfigRecord = {
    readonly serviceId: string
    readonly enabled: boolean
    readonly alertOnFailure: boolean
    readonly alertWebhookUrl: string | null
    readonly alertEmail: string | null
    readonly checkType: string
    readonly interval: number
    readonly timeout: number
    readonly retries: number
    readonly startPeriod: number
}

/** The newest successful deployment's environment for a service. */
export type ServiceHealthEnvironment = {
    readonly id: string | null
    readonly name: string | null
}

/** The newest check per service, reduced to the fields a transition needs. */
export type ServiceHealthLatestCheck = {
    readonly status: ServiceHealthStatus
    readonly checkedAt: Date
}

/** One row of `health_checks`; a response body is never part of it. */
export type ServiceHealthCheckInsert = {
    readonly serviceId: string
    /**
     * The environment the latest successful deployment targeted, when the
     * repository could resolve one. Null means the probe is service-scoped, not
     * that the service has no environment.
     */
    readonly environmentId: string | null
    readonly status: ServiceHealthStatus
    readonly message: string
    readonly details: Record<string, unknown>
    readonly responseTime: number | null
    readonly checkType: 'http' | 'docker' | 'command'
    readonly checkConfig: Record<string, unknown>
    readonly checkedAt: Date
}

export type ServiceHealthCheckRow = ServiceHealthCheckInsert & {
    readonly id: string
    readonly createdAt: Date
}

/** The durable sweep ledger row, as `health_check_jobs` stores it. */
export type ServiceHealthJobRow = {
    readonly name: string
    readonly cronExpression: string
    readonly enabled: boolean
    readonly batchSize: number
    readonly timeout: number
    readonly lastRun: Date | null
    readonly nextRun: Date | null
    readonly runCount: number
}

export type ServiceHealthRepositoryShape = {
    readonly listActiveServices: () => Effect.Effect<
        ServiceHealthServiceRow[],
        StorageFailure
    >
    readonly listConfigs: (
        serviceIds: readonly string[]
    ) => Effect.Effect<
        Map<string, ServiceHealthConfigRecord>,
        StorageFailure,
        DatabasePort
    >
    readonly latestChecks: (
        serviceIds: readonly string[]
    ) => Effect.Effect<
        Map<string, ServiceHealthLatestCheck>,
        StorageFailure,
        DatabasePort
    >
    /** The environment the newest successful deployment targeted, per service. */
    readonly latestEnvironments: (
        serviceIds: readonly string[]
    ) => Effect.Effect<
        Map<string, ServiceHealthEnvironment>,
        StorageFailure
    >
    readonly insertCheck: (
        row: ServiceHealthCheckInsert
    ) => Effect.Effect<ServiceHealthCheckRow, StorageFailure, DatabasePort>
    /** Create the config row from the declaration when absent; never touch an existing one. */
    readonly ensureConfig: (
        service: ServiceHealthServiceRow,
        now: Date
    ) => Effect.Effect<void, StorageFailure, DatabasePort>
    readonly job: (
        name: string
    ) => Effect.Effect<ServiceHealthJobRow | null, StorageFailure, DatabasePort>
    /** Create the ledger row when absent; returns the row that exists afterwards. */
    readonly ensureJob: (
        name: string,
        now: Date
    ) => Effect.Effect<ServiceHealthJobRow, StorageFailure, DatabasePort>
    readonly recordRun: (
        name: string,
        now: Date,
        intervalMs: number
    ) => Effect.Effect<ServiceHealthJobRow, StorageFailure, DatabasePort>
    readonly pruneChecks: (
        before: Date
    ) => Effect.Effect<number, StorageFailure, DatabasePort>
}

const declarationOf = (
    service: ServiceHealthServiceRow
): ServiceHealthProbeDeclaration => ({
    path: service.healthCheckPath,
    method: service.healthCheckMethod,
    scheme: service.healthCheckScheme,
    host: service.healthCheckHost,
    port: service.healthCheckPort,
    expectedStatus: service.healthCheckExpectedStatus,
    expectedText: service.healthCheckExpectedText,
})

/** Peer read contracts cap every id list and the active-service limit at this many rows. */
const PEER_READS_MAX_IDS = 500

function chunksOf<T>(items: readonly T[], size: number): T[][] {
    const chunks: T[][] = []
    for (let index = 0; index < items.length; index += size) {
        chunks.push(items.slice(index, index + size))
    }
    return chunks
}

export class ServiceHealthRepository extends Context.Service<
    ServiceHealthRepository,
    ServiceHealthRepositoryShape
>()('health/ServiceHealthRepository') {
    static readonly live = class ServiceHealthRepositoryImpl implements ServiceHealthRepositoryShape {
        constructor(private readonly peer?: PeerReads) {}

        listActiveServices(): ReturnType<
            ServiceHealthRepositoryShape['listActiveServices']
        > {
            const peerReads = this.peer
            return Effect.gen(function* () {
                const peer = yield* requirePeerReads(peerReads)
                const { services } = yield* peer.call(
                    'project',
                    projectInternalReadsContract,
                    (client) =>
                        client.serviceHealthRefs({
                            // The project contract caps this read at 500; the sweep's
                            // own bound is larger, so take what the peer can answer.
                            limit: Math.min(
                                SERVICE_HEALTH_MAX_SERVICES,
                                PEER_READS_MAX_IDS
                            ),
                        })
                )
                return services.map(
                    (service): ServiceHealthServiceRow => ({
                        id: service.id,
                        projectId: service.projectId,
                        name: service.name,
                        port: service.port,
                        healthCheckPath: service.healthCheckPath,
                        healthCheckInterval: service.healthCheckInterval,
                        healthCheckTimeout: service.healthCheckTimeout,
                        healthCheckRetries: service.healthCheckRetries,
                        healthCheckMethod: service.healthCheckMethod,
                        healthCheckScheme: service.healthCheckScheme,
                        healthCheckHost: service.healthCheckHost,
                        healthCheckPort: service.healthCheckPort,
                        healthCheckStartPeriod: service.healthCheckStartPeriod,
                        healthCheckExpectedStatus:
                            service.healthCheckExpectedStatus,
                        healthCheckExpectedText:
                            service.healthCheckExpectedText,
                        healthCheckCommand: service.healthCheckCommand,
                    })
                )
            })
        }

        listConfigs(
            serviceIds: readonly string[]
        ): ReturnType<ServiceHealthRepositoryShape['listConfigs']> {
            return Effect.gen(function* () {
                if (serviceIds.length === 0) {
                    return new Map<string, ServiceHealthConfigRecord>()
                }
                const database = yield* DatabasePort
                const rows = yield* storage(database, (db) =>
                    db
                        .select({
                            serviceId: serviceHealthConfigs.serviceId,
                            enabled: serviceHealthConfigs.enabled,
                            alertOnFailure: serviceHealthConfigs.alertOnFailure,
                            alertWebhookUrl:
                                serviceHealthConfigs.alertWebhookUrl,
                            alertEmail: serviceHealthConfigs.alertEmail,
                            checkType: serviceHealthConfigs.checkType,
                            interval: serviceHealthConfigs.interval,
                            timeout: serviceHealthConfigs.timeout,
                            retries: serviceHealthConfigs.retries,
                            startPeriod: serviceHealthConfigs.startPeriod,
                        })
                        .from(serviceHealthConfigs)
                        .where(
                            inArray(serviceHealthConfigs.serviceId, [
                                ...serviceIds,
                            ])
                        )
                )
                return new Map(rows.map((row) => [row.serviceId, row]))
            })
        }

        latestChecks(
            serviceIds: readonly string[]
        ): ReturnType<ServiceHealthRepositoryShape['latestChecks']> {
            return Effect.gen(function* () {
                if (serviceIds.length === 0) {
                    return new Map<string, ServiceHealthLatestCheck>()
                }
                const database = yield* DatabasePort
                const rows = yield* storage(database, (db) =>
                    db
                        .selectDistinctOn([healthChecks.serviceId], {
                            serviceId: healthChecks.serviceId,
                            status: healthChecks.status,
                            checkedAt: healthChecks.checkedAt,
                        })
                        .from(healthChecks)
                        .where(inArray(healthChecks.serviceId, [...serviceIds]))
                        .orderBy(
                            healthChecks.serviceId,
                            desc(healthChecks.checkedAt)
                        )
                )
                return new Map(
                    rows.map((row) => [
                        row.serviceId,
                        { status: row.status, checkedAt: row.checkedAt },
                    ])
                )
            })
        }

        /**
         * The environment each service's newest successful deployment targeted.
         *
         * A service row has no `environment_id`; a deployment is what names the
         * environment. Reading the newest successful one is the honest attribution
         * for a probe: that is where the running container came from. A service
         * with no successful deployment stays absent (null on its check).
         */
        latestEnvironments(
            serviceIds: readonly string[]
        ): ReturnType<ServiceHealthRepositoryShape['latestEnvironments']> {
            const peerReads = this.peer
            return Effect.gen(function* () {
                if (serviceIds.length === 0) {
                    return new Map<string, ServiceHealthEnvironment>()
                }
                const peer = yield* requirePeerReads(peerReads)
                const deploymentRows: Array<{
                    readonly serviceId: string
                    readonly environmentId: string | null
                    readonly environment: string
                }> = []
                for (const ids of chunksOf(serviceIds, PEER_READS_MAX_IDS)) {
                    const { rows } = yield* peer.call(
                        'runtime',
                        runtimeInternalReadsContract,
                        (client) =>
                            client.latestSuccessfulEnvironmentByService({
                                serviceIds: ids,
                            })
                    )
                    deploymentRows.push(...rows)
                }

                const environmentIds = [
                    ...new Set(
                        deploymentRows
                            .map((row) => row.environmentId)
                            .filter((id): id is string => id !== null)
                    ),
                ]
                const environmentNames = new Map<string, string>()
                for (const ids of chunksOf(
                    environmentIds,
                    PEER_READS_MAX_IDS
                )) {
                    const { environments } = yield* peer.call(
                        'project',
                        projectInternalReadsContract,
                        (client) => client.environmentRefs({ ids })
                    )
                    for (const environment of environments) {
                        environmentNames.set(environment.id, environment.name)
                    }
                }

                return new Map(
                    deploymentRows.map((row) => [
                        row.serviceId,
                        {
                            id: row.environmentId,
                            name:
                                row.environmentId === null
                                    ? row.environment
                                    : (environmentNames.get(
                                          row.environmentId
                                      ) ?? row.environment),
                        },
                    ])
                )
            })
        }

        insertCheck(
            row: ServiceHealthCheckInsert
        ): ReturnType<ServiceHealthRepositoryShape['insertCheck']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const rows = yield* storage(database, (db) =>
                    db
                        .insert(healthChecks)
                        .values({
                            serviceId: row.serviceId,
                            // TODO: resolve the probe environment once a service-level
                            // probe can be scoped to one; the column exists and is nullable.
                            environmentId: row.environmentId,
                            status: row.status,
                            message: row.message,
                            details: row.details,
                            responseTime: row.responseTime,
                            checkType: row.checkType,
                            checkConfig: row.checkConfig,
                            checkedAt: row.checkedAt,
                        })
                        .returning()
                )
                const inserted = rows[0]
                if (inserted === undefined) {
                    return yield* new StorageFailure({
                        cause: new Error('health check insert returned no row'),
                    })
                }
                // The database row widens `status` to the whole health vocabulary;
                // return the value this insert supplied, narrowed and fully typed.
                return {
                    id: inserted.id,
                    createdAt: inserted.createdAt,
                    ...row,
                }
            })
        }

        ensureConfig(
            service: ServiceHealthServiceRow,
            now: Date
        ): ReturnType<ServiceHealthRepositoryShape['ensureConfig']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                yield* storage(database, (db) =>
                    db
                        .insert(serviceHealthConfigs)
                        .values({
                            serviceId: service.id,
                            // The operator's switch and alert fields are defaults ONLY
                            // on creation; the conflict clause leaves an existing row alone.
                            enabled: true,
                            checkType: 'http',
                            interval:
                                service.healthCheckInterval ??
                                SERVICE_HEALTH_DEFAULT_INTERVAL_SECONDS,
                            timeout:
                                service.healthCheckTimeout ??
                                SERVICE_HEALTH_DEFAULT_TIMEOUT_SECONDS,
                            retries:
                                service.healthCheckRetries ??
                                SERVICE_HEALTH_DEFAULT_RETRIES,
                            startPeriod:
                                service.healthCheckStartPeriod ??
                                SERVICE_HEALTH_DEFAULT_START_PERIOD_SECONDS,
                            config: probeConfigSnapshot(declarationOf(service)),
                            alertOnFailure: true,
                            alertWebhookUrl: null,
                            alertEmail: null,
                            createdAt: now,
                            updatedAt: now,
                        })
                        .onConflictDoNothing({
                            target: serviceHealthConfigs.serviceId,
                        })
                )
            })
        }

        job(name: string): ReturnType<ServiceHealthRepositoryShape['job']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const rows = yield* storage(database, (db) =>
                    db
                        .select({
                            name: healthCheckJobs.name,
                            cronExpression: healthCheckJobs.cronExpression,
                            enabled: healthCheckJobs.enabled,
                            batchSize: healthCheckJobs.batchSize,
                            timeout: healthCheckJobs.timeout,
                            lastRun: healthCheckJobs.lastRun,
                            nextRun: healthCheckJobs.nextRun,
                            runCount: healthCheckJobs.runCount,
                        })
                        .from(healthCheckJobs)
                        .where(eq(healthCheckJobs.name, name))
                        .limit(1)
                )
                return rows[0] ?? null
            })
        }

        ensureJob(
            name: string,
            now: Date
        ): ReturnType<ServiceHealthRepositoryShape['ensureJob']> {
            return Effect.gen({ self: this }, function* () {
                const database = yield* DatabasePort
                yield* storage(database, (db) =>
                    db
                        .insert(healthCheckJobs)
                        .values({
                            name,
                            // Cron text documents the one-minute cadence; the
                            // leader-leased in-process scheduler is what drives it
                            // (there is no cron parser in this module).
                            cronExpression: SERVICE_HEALTH_JOB_CRON,
                            enabled: true,
                            batchSize: SERVICE_HEALTH_DEFAULT_BATCH_SIZE,
                            timeout: SERVICE_HEALTH_DEFAULT_JOB_TIMEOUT_SECONDS,
                            createdAt: now,
                            updatedAt: now,
                        })
                        .onConflictDoNothing({ target: healthCheckJobs.name })
                )
                const row = yield* this.job(name)
                if (row === null) {
                    return yield* new StorageFailure({
                        cause: new Error(
                            `health check job '${name}' disappeared after insert`
                        ),
                    })
                }
                return row
            })
        }

        recordRun(
            name: string,
            now: Date,
            intervalMs: number
        ): ReturnType<ServiceHealthRepositoryShape['recordRun']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const rows = yield* storage(database, (db) =>
                    db
                        .update(healthCheckJobs)
                        .set({
                            lastRun: now,
                            nextRun: nextRun(now, intervalMs),
                            runCount: sql`${healthCheckJobs.runCount} + 1`,
                            updatedAt: now,
                        })
                        .where(eq(healthCheckJobs.name, name))
                        .returning({
                            name: healthCheckJobs.name,
                            cronExpression: healthCheckJobs.cronExpression,
                            enabled: healthCheckJobs.enabled,
                            batchSize: healthCheckJobs.batchSize,
                            timeout: healthCheckJobs.timeout,
                            lastRun: healthCheckJobs.lastRun,
                            nextRun: healthCheckJobs.nextRun,
                            runCount: healthCheckJobs.runCount,
                        })
                )
                const row = rows[0]
                if (row === undefined) {
                    return yield* new StorageFailure({
                        cause: new Error(
                            `health check job '${name}' was not recorded`
                        ),
                    })
                }
                return row
            })
        }

        pruneChecks(
            before: Date
        ): ReturnType<ServiceHealthRepositoryShape['pruneChecks']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const deleted = yield* storage(database, (db) =>
                    db
                        .delete(healthChecks)
                        .where(lt(healthChecks.checkedAt, before))
                        .returning({ id: healthChecks.id })
                )
                return deleted.length
            })
        }
    }
}
