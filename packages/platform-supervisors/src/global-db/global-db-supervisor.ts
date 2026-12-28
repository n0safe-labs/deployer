/**
 * Supervises the LOCALLY-MANAGED global Postgres.
 *
 * Activation is driven by the persisted `node_config.databaseProvisioning` marker:
 *   - "local": the API spawned its own Postgres during setup; this supervisor owns its desired state
 *     (ensure it runs, report health).
 *   - "external": the operator supplied a database URL. Nothing is managed by this API, so the host does
 *     not register the supervisor and the startup guard / probe path applies instead.
 *   - null: legacy or unknown, treated as external.
 *
 * The desired swarm spec is `buildPostgresSpec` from `@deployer/docker` (setup provisions the very
 * first instance through the same builder), so the supervisor delegates instead of duplicating it.
 */
import { Effect } from 'effect'

import type { SwarmServiceSpecInput } from '@deployer/contracts-entities'
import {
    attachPostgresOverlay,
    buildPostgresSpec,
    makePostgresProvisioner,
    MANAGED_POSTGRES_CONTAINER_NAME,
    MANAGED_POSTGRES_VOLUME_NAME,
    managedPostgresServiceName,
    resolveSupervisorRuntime,
    type DockerEngineShape,
    type DockerError,
    type PostgresIdentity,
} from '@deployer/docker'
import {
    managedPostgresReplicaServiceName,
    resolvePostgresHaPlan,
    type PostgresArchiveConfig,
} from '@deployer/docker/provisioning/postgres'
import {
    withBackoff,
    type ProbeResult,
    type SupervisorSpec,
} from '@deployer/supervision'

import {
    describeDockerFailure,
    SupervisedResourceMissing,
    SupervisedResourceUnavailable,
} from '../errors'
import { SwarmServiceOpsLive } from '../swarm-service/swarm-service-ops'

import { parsePostgresUrl } from './connection'
import { probeExternalDatabase } from './external-probe'
import {
    GLOBAL_DB_SUPERVISOR_ID,
    globalDbProcessInfoSchema,
    globalDbSupervisorPayloadSchema,
    type GlobalDbSupervisorPayload,
} from './schemas'

export type GlobalDbConfig = {
    readonly prefix: () => string | undefined
    /** Credentials and image of the managed database, resolved from the environment. */
    readonly identity: () => PostgresIdentity
    /** The deployment (compose/operator) owns Postgres: the API never supervises it. */
    readonly composeManaged: () => boolean
    readonly runtimeOverride: () => string | undefined
    /** `node_config.databaseProvisioning`. */
    readonly provisioning: () => string | null | undefined
    /** The persisted database DSN; empty when nothing was written yet. */
    readonly databaseUrl: () => string
    /** Optional HA request; absent keeps the single-primary behavior every existing registration has. */
    readonly ha?: () => GlobalDbHaConfig
}

/** What the operator asked for, and how many nodes the swarm can actually place a replica on. */
export type GlobalDbHaConfig = {
    readonly requested: boolean
    readonly replicaCount: number
    readonly archive?: PostgresArchiveConfig
    /** Ready, active nodes at the time the config was built; the plan refuses HA without one extra. */
    readonly availableNodes: number
}

export type GlobalDbDeps = {
    readonly engine: DockerEngineShape
    readonly config: GlobalDbConfig
    readonly logger: {
        readonly log: (message: string) => void
        readonly warn?: (message: string) => void
    }
}

export type GlobalDbSupervisor = {
    readonly spec: SupervisorSpec<
        typeof globalDbSupervisorPayloadSchema,
        typeof globalDbProcessInfoSchema
    >
}

export function makeGlobalDbSupervisor({
    engine,
    config,
    logger,
}: GlobalDbDeps): GlobalDbSupervisor {
    const ops = new SwarmServiceOpsLive(engine)
    const provisioner = makePostgresProvisioner(engine)

    const warn = (message: string): void => {
        if (logger.warn !== undefined) logger.warn(message)
        else logger.log(message)
    }
    let lastManagedProbeFailure: string | null = null
    let lastExternalStatus: {
        readonly healthy: boolean
        readonly cause: string | null
    } | null = null

    const serviceName = () => managedPostgresServiceName(config.prefix())
    const swarmSpec = (): SwarmServiceSpecInput =>
        buildPostgresSpec({
            prefix: config.prefix(),
            identity: config.identity(),
        })
    /** True only when this node manages its own Postgres. */
    const isManagedDatabase = () => config.provisioning() === 'local'

    const converge: Effect.Effect<void, unknown> = Effect.gen(function* () {
        // Defensive: unregistered supervisors never run, but the orchestration layer can be asked to
        // ensure all, and an external database must never be touched.
        if (!isManagedDatabase()) return

        const { runtime } = resolveSupervisorRuntime({
            managed: config.composeManaged(),
            rawRuntime: config.runtimeOverride(),
            swarmActive: yield* engine.swarmCluster.isActive(),
            scope: 'mesh-wide',
        })

        if (runtime === 'managed') {
            logger.log(
                'Global-DB managed (compose/operator) — link-only wiring active'
            )
            return
        }
        if (runtime === 'unavailable') {
            // No swarm means nowhere to schedule Postgres. Surface the cause instead of silently running a
            // second, container-based copy.
            return yield* Effect.fail(
                new SupervisedResourceUnavailable({
                    resource: 'Global Postgres',
                    reason: 'requires an active swarm engine or managed (compose/operator) ownership — no legacy container fallback. SwarmBootstrapService should have converged the engine.',
                })
            )
        }

        const haConfig = config.ha?.()
        const haPlan =
            haConfig === undefined
                ? undefined
                : resolvePostgresHaPlan({
                      requested: haConfig.requested,
                      replicaCount: haConfig.replicaCount,
                      availableNodes: haConfig.availableNodes,
                      archive: haConfig.archive ?? null,
                  })
        if (haConfig?.requested === true && haPlan?.ok === false) {
            // Keep the single primary serving. HA is a topology that cannot exist on this swarm yet, not a
            // reason to take the database down; the probe reports the refusal instead of claiming HA.
            const reason = haPlan.reason
            logger.log(
                `Global-DB HA refused: ${reason} Keeping the single primary.`
            )
        }
        const haReplicaCount = haPlan?.ok === true ? haPlan.replicaCount : 0
        const haArchive = haPlan?.ok === true ? haPlan.archive : null

        const swarm = Effect.gen(function* () {
            // Clean the container-era incarnation an older install left behind: swarm owns the database now.
            yield* engine.containers.removeIfExists(
                MANAGED_POSTGRES_CONTAINER_NAME
            )
            let spec: SwarmServiceSpecInput
            if (haConfig?.requested === true && haReplicaCount > 0) {
                // The provisioner owns both the primary settings and the replica services, so converge can
                // never build a primary that its replicas cannot stream from.
                spec = yield* provisioner.ensure({
                    prefix: config.prefix(),
                    identity: config.identity(),
                    ha: {
                        replicaCount: haReplicaCount,
                        archive: haArchive ?? undefined,
                    },
                })
            } else if (
                haConfig?.requested === true &&
                haReplicaCount === 0 &&
                haConfig.archive !== undefined
            ) {
                // PITR is independent of replication: `archive_mode`/`archive_command` are PRIMARY settings, so a
                // refused replica plan (no second node) must not drop an archive the operator configured.
                // `provisioner.ensure` refuses `replicaCount: 0` as "HA without replicas", so this path reconciles
                // the same `buildPostgresSpec` primary directly, creating no replica services.
                spec = attachPostgresOverlay(
                    buildPostgresSpec({
                        prefix: config.prefix(),
                        identity: config.identity(),
                        ha: {
                            replicaCount: 0,
                            archive: haConfig.archive,
                        },
                    }),
                    config.prefix()
                )
                yield* provisioner.ensureOverlay(config.prefix())
                yield* engine.swarmServices.reconcile(spec)
            } else {
                spec = attachPostgresOverlay(swarmSpec(), config.prefix())
                yield* provisioner.ensureOverlay(config.prefix())
                yield* engine.swarmServices.reconcile(spec)
            }
            const service = yield* engine.swarmServices.inspect(spec.name)
            if (!service.ID)
                return yield* Effect.fail(
                    new SupervisedResourceMissing({
                        resource: `Global-DB swarm service '${spec.name}'`,
                    })
                )
        })
        yield* withBackoff('Postgres (swarm) convergence', swarm, {
            maxAttempts: 3,
        })
    })

    /**
     * The locally-managed Postgres SWARM SERVICE + data volume + replica services. A service whose inspect
     * fails is reported as absent: the payload records what failed instead of the probe throwing.
     *
     * HA is reported from REAL task counts: `replicas-converged` requires every planned replica to have a
     * running task. A single-task database with HA requested is `single` (and unhealthy), never "HA".
     */
    const probeManaged = Effect.gen(function* () {
        let failure: string | null = null
        const recordFailure = (error: unknown): void => {
            const cause = describeDockerFailure(error)
            if (failure === null) failure = cause
            if (lastManagedProbeFailure === cause) return
            lastManagedProbeFailure = cause
            warn(`managed Postgres probe failed: ${cause}`)
        }

        const service = yield* ops.serviceHealth(serviceName()).pipe(
            Effect.map((health) => ({
                serviceId: health.id ?? null,
                exists: true as const,
                createdAt: health.createdAt,
                updatedAt: health.updatedAt,
                serviceName: health.name,
                runningTasks: health.runningTasks,
                totalTasks: health.totalTasks,
            })),
            // Absent (404) is missing; any other engine failure is a failed probe, never "missing".
            Effect.catchTag('DockerNotFound', () => Effect.succeed(null)),
            Effect.catch((error) =>
                Effect.sync(() => {
                    recordFailure(error)
                    return null
                })
            )
        )
        // Data-volume usage (`Size` may be null until docker has COW stats).
        const inspected = yield* engine.volumes
            .inspect(MANAGED_POSTGRES_VOLUME_NAME)
            .pipe(
                Effect.catchTag('DockerNotFound', () => Effect.succeed(null)),
                Effect.catch((error) =>
                    Effect.sync(() => {
                        recordFailure(error)
                        return null
                    })
                )
            )
        const volume =
            inspected === null
                ? null
                : {
                      name: MANAGED_POSTGRES_VOLUME_NAME,
                      mountpoint: inspected.Mountpoint,
                      sizeBytes: inspected.UsageData?.Size ?? null,
                  }

        const haConfig = config.ha?.()
        const requested = haConfig?.requested === true
        const plan =
            haConfig === undefined
                ? undefined
                : resolvePostgresHaPlan({
                      requested: haConfig.requested,
                      replicaCount: haConfig.replicaCount,
                      availableNodes: haConfig.availableNodes,
                      archive: haConfig.archive ?? null,
                  })
        const replicas: { name: string; runningTasks: number }[] = []
        let state: 'single' | 'replicas-converged' | 'refused' = 'single'
        let reason: string | null = null
        if (requested) {
            if (plan?.ok === false) {
                state = 'refused'
                reason = plan.reason
            } else if (plan?.ok === true && plan.replicaCount > 0) {
                for (let index = 1; index <= plan.replicaCount; index += 1) {
                    const name = managedPostgresReplicaServiceName(
                        config.prefix(),
                        index
                    )
                    const health = yield* ops
                        .serviceHealth(name)
                        .pipe(
                            Effect.catchTag('DockerNotFound', () =>
                                Effect.succeed(null)
                            ),
                            Effect.catch((error) =>
                                Effect.sync(() => {
                                    recordFailure(error)
                                    return null
                                })
                            )
                        )
                    replicas.push({
                        name,
                        runningTasks: health?.runningTasks ?? 0,
                    })
                }
                const converged = replicas.every(
                    (replica) => replica.runningTasks > 0
                )
                state = converged ? 'replicas-converged' : 'single'
                reason = converged
                    ? null
                    : 'HA is requested but not every replica has a running task'
            }
        }

        return {
            managed: {
                mode: 'managed' as const,
                service,
                volume,
                publishedPort: swarmSpec().endpointPorts[0]?.publishedPort ?? null,
                ha: { requested, state, reason, replicas },
            },
            failure,
        }
    })

    const stamp = (startedAt: number) => ({
        checkedAt: new Date().toISOString(),
        latencyMs: Date.now() - startedAt,
    })

    /** REAL health observation. Managed: service, volume and port measurements. External: `SELECT 1` + the table listing. */
    const probe: Effect.Effect<
        ProbeResult<GlobalDbSupervisorPayload>,
        DockerError
    > = Effect.gen(function* () {
        const startedAt = Date.now()

        if (!isManagedDatabase()) {
            const external = yield* probeExternalDatabase(config.databaseUrl())
            const failureCause = external.select1.ok
                ? null
                : (external.failureReason ?? 'SELECT 1 failed')
            const detail = external.select1.ok
                ? `database reachable (${String(external.tableCount)} tables in "${external.database}")`
                : `database unreachable — ${failureCause ?? 'SELECT 1 failed'}`
            if (
                lastExternalStatus === null ||
                lastExternalStatus.healthy !== external.select1.ok ||
                lastExternalStatus.cause !== failureCause
            ) {
                const recovered =
                    external.select1.ok &&
                    lastExternalStatus !== null &&
                    !lastExternalStatus.healthy
                lastExternalStatus = {
                    healthy: external.select1.ok,
                    cause: failureCause,
                }
                if (external.select1.ok) {
                    logger.log(
                        `${recovered ? 'External database UP (recovered)' : 'External database UP'}: ${detail}`
                    )
                } else {
                    warn(`External database DOWN: ${failureCause ?? 'SELECT 1 failed'}`)
                }
            }
            return {
                healthy: external.select1.ok,
                detail,
                payload: {
                    ...stamp(startedAt),
                    mode: 'external' as const,
                    select1: external.select1,
                    tableCount: external.tableCount,
                    tables: external.tables,
                    database: external.database,
                },
            }
        }

        const observed = yield* probeManaged
        const managed = observed.managed
        if (observed.failure === null) lastManagedProbeFailure = null
        const runningTasks = managed.service?.runningTasks ?? 0
        const exists = managed.service?.exists === true
        const haConverged =
            !managed.ha.requested || managed.ha.state === 'replicas-converged'
        const healthy =
            observed.failure === null &&
            exists &&
            runningTasks > 0 &&
            haConverged
        const haNote = managed.ha.requested
            ? `; HA ${managed.ha.state}${managed.ha.reason === null ? '' : `: ${managed.ha.reason}`}`
            : ''
        return {
            healthy,
            detail:
                observed.failure !== null
                    ? `managed Postgres probe failed: ${observed.failure}`
                    : healthy
                      ? `managed Postgres service running (tasks=${String(runningTasks)}, host :${String(managed.publishedPort ?? '?')}, volume ${String(managed.volume?.sizeBytes ?? '?')} B${haNote})`
                      : !exists
                        ? 'managed Postgres swarm service missing'
                        : runningTasks > 0
                          ? `managed Postgres primary is running but HA is not converged (tasks=${String(runningTasks)}${haNote})`
                          : `managed Postgres service exists but has no running task (tasks=${String(runningTasks)})${haNote}`,
            payload: { ...stamp(startedAt), ...managed },
        }
    })

    const spec: GlobalDbSupervisor['spec'] = {
        id: GLOBAL_DB_SUPERVISOR_ID,
        description:
            'Global Postgres database (locally-managed container or provided URL)',
        payloadSchema: globalDbSupervisorPayloadSchema,
        processInfoSchema: globalDbProcessInfoSchema,
        converge,
        probe,
        degradedPayload: () => ({
            checkedAt: new Date().toISOString(),
            latencyMs: 0,
            mode: 'external',
            select1: { ok: false, latencyMs: null },
            tableCount: 0,
            tables: [],
            database: 'unknown',
        }),
        processInfo: Effect.suspend(() =>
            ops.describeProcess(swarmSpec()).pipe(
                Effect.map((process) => ({
                    process,
                    connection: parsePostgresUrl(config.databaseUrl()),
                }))
            )
        ),
        blocker: ops.blockerUntilSwarm({ managed: false }),
    }

    return { spec }
}
