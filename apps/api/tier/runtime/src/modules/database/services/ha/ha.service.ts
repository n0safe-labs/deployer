import { randomUUID } from 'node:crypto'

import { Context, Duration, Effect, Result } from 'effect'

import type { DockerodeNodeSummary } from '@deployer/contracts-entities'
import {
    DockerEngine,
    type CreateContainerOptions,
    type DockerEngineShape,
} from '@deployer/docker'
import type {
    DatabaseHaEnableInput,
    DatabaseHaEvent,
    DatabaseHaFailoverInput,
    DatabaseHaFailoverResult,
    DatabaseHaMember,
    DatabaseHaStatusResponse,
    DatabaseHaUpdateInput,
} from '@deployer/runtime-contracts'

import {
    RuntimeConflict,
    RuntimeInvalid,
    RuntimeNotFound,
} from '../../../../core/runtime.errors'
import { RuntimeHaRefused } from '../../ha-refused.error'
import { RuntimeHaUnsupported } from '../../ha-unsupported.error'
import {
    HA_FAILOVER_GRACE_MS,
    HA_IN_RECOVERY_SQL,
    HA_LEASE_TTL_MS,
    HA_PG_HBA_CONFIG_NAME,
    HA_PG_HBA_CONTENT,
    HA_PROMOTE_SQL,
    HA_READ_ONLY_STATEMENTS,
    HA_READ_WRITE_STATEMENTS,
    HA_REPLICATION_ROLE_SCRIPT,
    HA_REPLICATION_USER,
    HA_PRIMARY_OBSERVATION_SQL,
    HA_STANDBY_OBSERVATION_SQL,
    HA_TIMELINE_SQL,
    HA_WRITE_PROBE_SQL,
    assertHaDistinctVolumes,
    assertHaFailoverConfirmed,
    assertHaFenceConfirmed,
    assertHaLeaseOwned,
    assertHaPromotionVerified,
    buildHaPrimarySpec,
    buildHaStandbySpec,
    buildHaStatus,
    classifyHaMember,
    decideHaLease,
    haCloneCommand,
    haPrimaryConninfo,
    haPsqlCommand,
    haPsqlStatementsCommand,
    haReplicationRoleCommand,
    haStandbyServiceName,
    haStandbyVolumeName,
    lsnLagBytes,
    parseHaInRecovery,
    parseHaPrimaryObservation,
    parseHaStandbyObservation,
    parseHaTimeline,
    planHaTopology,
    replayLagSeconds,
    safeHaError,
    selectHaPromotionCandidate,
} from '../../ha/ha.rules'
import {
    DATABASE_DATA_PATHS,
    MANAGED_DATABASE_OVERLAY,
    buildManagedDatabaseSpec,
    managedDatabaseTargetServiceName,
} from '../../managed-database/managed-database.rules'
import { HaStore } from '../../repositories/ha.repository'
import { PitrStore } from '../../repositories/pitr.repository'

import type {
    HaPromotionObservation,
    HaStandbyObservation,
} from '../../ha/ha.rules'
import type {
    HaDatabaseRecord,
    HaEventInput,
    HaMemberRecord,
    HaReplicaSetBundle,
    HaReplicaSetRecord,
} from '../../repositories/ha.repository'

export type HaServiceShape = HaServiceImpl

type OneShotResult = {
    readonly exitCode: number
    readonly output: string
}

type ObservedBundle = {
    readonly set: HaReplicaSetRecord
    readonly members: HaMemberRecord[]
    readonly observations: HaPromotionObservation[]
}

type FenceResult =
    | { readonly ok: true; readonly mode: 'stopped' | 'read-only' | 'none' }
    | { readonly ok: false; readonly reason: string }

function reasonOf(cause: unknown): string {
    if (
        cause !== null &&
        typeof cause === 'object' &&
        'reason' in cause &&
        typeof (cause as { reason?: unknown }).reason === 'string'
    ) {
        return (cause as { reason: string }).reason
    }
    return cause instanceof Error ? cause.message : String(cause)
}

function activePublicPort(
    row: Pick<HaDatabaseRecord, 'publicPort' | 'publicPortExpiresAt'>,
    now: Date
): number | null {
    if (row.publicPort === null) return null
    if (row.publicPortExpiresAt === null) return row.publicPort
    return row.publicPortExpiresAt.getTime() > now.getTime()
        ? row.publicPort
        : null
}

function toHaMemberDto(row: HaMemberRecord): DatabaseHaMember {
    return {
        id: row.id,
        databaseId: row.databaseId,
        role: row.role,
        status: row.status,
        serviceName: row.serviceName,
        volumeName: row.volumeName,
        endpoint: row.endpoint,
        nodeId: row.nodeId,
        lastLsn: row.lastLsn,
        replayLsn: row.replayLsn,
        lagBytes: row.lagBytes,
        lagSeconds: row.lagSeconds,
        healthy: row.status === 'streaming',
        lastSeenAt: row.lastSeenAt,
        leaseEpoch: row.leaseEpoch,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

/**
 * Streaming-replication HA for a platform-managed Postgres database
 * (docs/architecture/44-postgres-pitr-ha.md, phase 4).
 *
 * The service owns one convergence run per database at a time. It never
 * promotes a standby unless the candidate holds the lease AND the old primary
 * has been fenced; a node that cannot prove both is reported degraded, not
 * guessed at.
 *
 * Automatic failover is OFF by default. The manual path requires
 * `confirm: true`, fences first, verifies writes, and records a local audit
 * event. A single-node deployment is answered as `single-node`; it is never
 * presented as a replica set.
 */
export class HaServiceImpl {
    private readonly active = new Set<string>()

    constructor(
        private readonly options: {
            readonly now?: () => Date
            readonly pollAttempts?: number
            readonly pollIntervalMs?: number
        } = {}
    ) {}

    private now(): Date {
        return this.options.now?.() ?? new Date()
    }

    private pollAttempts(): number {
        return Math.max(1, this.options.pollAttempts ?? 30)
    }

    private pollInterval(): Duration.Duration {
        return Duration.millis(Math.max(1, this.options.pollIntervalMs ?? 1000))
    }

    status(databaseId: string) {
        return Effect.gen({ self: this }, function* () {
            const database = yield* this.loadDatabase(databaseId)
            const bundle = yield* this.loadBundle(databaseId)
            const lastEvent = yield* this.lastEvent(databaseId)
            const now = this.now()
            if (
                bundle === null ||
                database.engine !== 'postgres' ||
                bundle.set.topology !== 'replica-set' ||
                bundle.set.status === 'disabled' ||
                bundle.set.status === 'single-node'
            ) {
                return buildHaStatus({
                    databaseId,
                    engine: database.engine,
                    endpoint:
                        bundle?.set.endpoint ??
                        managedDatabaseTargetServiceName(database),
                    set: bundle?.set ?? null,
                    members: (bundle?.members ?? []).map((member) =>
                        toHaMemberDto(member)
                    ),
                    lastEvent,
                    now,
                })
            }
            const docker = yield* DockerEngine
            const observed = yield* this.observeSet(docker, database, bundle)
            const latestEvent = yield* this.lastEvent(databaseId)
            return this.statusOf(database, observed, latestEvent)
        })
    }

    enable(databaseId: string, input: DatabaseHaEnableInput | undefined) {
        const standbyCount = input?.standbyCount ?? 1
        const autoFailover = input?.autoFailover ?? false
        return this.exclusive(
            databaseId,
            'enable high availability',
            Effect.gen({ self: this }, function* () {
                const database = yield* this.loadDatabase(databaseId)
                if (database.engine !== 'postgres') {
                    return yield* Effect.fail(
                        new RuntimeHaUnsupported({
                            code: 'invalid_engine',
                            reason: `engine_unsupported: streaming replication is only available for Postgres databases, not '${database.engine}'`,
                        })
                    )
                }
                if (database.status === 'stopped') {
                    return yield* Effect.fail(
                        new RuntimeHaUnsupported({
                            code: 'not_running',
                            reason: 'Start the database before enabling high availability',
                        })
                    )
                }
                const store = yield* HaStore
                const existing = yield* store.findReplicaSet(databaseId)
                const docker = yield* DockerEngine
                const endpoint =
                    existing?.set.endpoint ??
                    managedDatabaseTargetServiceName(database)
                const nodes: DockerodeNodeSummary[] = yield* docker.swarmNodes
                    .list()
                    .pipe(Effect.catch(() => Effect.succeed([])))
                const preferredNodeId = yield* this.primaryNodeId(
                    docker,
                    database
                )
                const planned = planHaTopology({
                    engine: database.engine,
                    standbyCount,
                    nodes: nodes.map((node) => ({
                        id: node.ID,
                        ready: node.Status.State === 'ready',
                        availability: node.Spec.Availability,
                    })),
                    preferredNodeId,
                })

                if (
                    existing === null ||
                    existing.set.topology === 'single-node'
                ) {
                    if (!planned.ok) {
                        if (planned.code === 'single_node') {
                            const set =
                                existing?.set ??
                                (yield* store.createReplicaSet({
                                    databaseId,
                                    status: 'single-node',
                                    topology: 'single-node',
                                    endpoint,
                                    standbyCount: 0,
                                    autoFailover: false,
                                }))
                            yield* store.updateReplicaSet(set.id, {
                                status: 'single-node',
                                topology: 'single-node',
                                endpoint,
                                standbyCount: 0,
                                autoFailover: false,
                                lastError: planned.reason,
                            })
                            yield* this.recordEventBestEffort({
                                replicaSetId: set.id,
                                databaseId,
                                kind: 'enable',
                                outcome: 'refused',
                                epoch: set.leaseEpoch,
                                message: planned.reason,
                            })
                            return yield* this.status(databaseId)
                        }
                        return yield* Effect.fail(
                            new RuntimeHaUnsupported({
                                code: planned.code,
                                reason: planned.reason,
                            })
                        )
                    }
                } else if (!planned.ok && planned.code === 'invalid_topology') {
                    return yield* Effect.fail(
                        new RuntimeHaUnsupported({
                            code: 'invalid_topology',
                            reason: planned.reason,
                        })
                    )
                }

                let set =
                    existing?.set ??
                    (yield* store.createReplicaSet({
                        databaseId,
                        status: 'enabling',
                        topology: 'replica-set',
                        endpoint,
                        standbyCount,
                        autoFailover,
                    }))
                const resuming =
                    set.status === 'disabled' ||
                    set.status === 'failed' ||
                    set.status === 'single-node' ||
                    existing === null ||
                    existing.set.topology === 'single-node'
                set = yield* store.updateReplicaSet(set.id, {
                    status: resuming ? 'enabling' : set.status,
                    topology: 'replica-set',
                    endpoint,
                    standbyCount,
                    autoFailover,
                    lastError: null,
                })
                const converged = yield* this.converge(
                    docker,
                    database,
                    { set, members: existing?.members ?? [] },
                    standbyCount,
                    planned.ok ? planned.nodeIds : []
                ).pipe(Effect.result)
                if (Result.isFailure(converged)) {
                    const reason = safeHaError(
                        reasonOf(converged.failure),
                        database.password
                    )
                    yield* store.updateReplicaSet(set.id, {
                        status: 'failed',
                        lastError: reason,
                    })
                    yield* this.recordEventBestEffort({
                        replicaSetId: set.id,
                        databaseId,
                        kind: 'enable',
                        outcome: 'failed',
                        epoch: set.leaseEpoch,
                        message: reason,
                    })
                    return yield* Effect.fail(
                        new RuntimeConflict({
                            reason: `High availability could not be enabled: ${reason}`,
                        })
                    )
                }
                const after = yield* store.findReplicaSet(databaseId)
                if (after !== null) {
                    const observed = yield* this.observeSet(
                        docker,
                        database,
                        after
                    ).pipe(
                        Effect.catch(() =>
                            Effect.succeed({
                                set: after.set,
                                members: after.members,
                                observations: [],
                            })
                        )
                    )
                    const status = this.statusOf(database, observed, null)
                    if (
                        status.status === 'degraded' &&
                        after.set.lastError === null
                    ) {
                        yield* store
                            .updateReplicaSet(set.id, {
                                lastError: status.message,
                            })
                            .pipe(Effect.ignore)
                    }
                }
                yield* this.recordEventBestEffort({
                    replicaSetId: set.id,
                    databaseId,
                    kind: 'enable',
                    outcome: 'succeeded',
                    epoch: set.leaseEpoch,
                    message: `Replica set enabled with ${String(standbyCount)} standby${standbyCount === 1 ? '' : 's'}`,
                })
                return yield* this.status(databaseId)
            })
        )
    }

    /**
     * Update the persisted HA policy/topology without disable + re-enable:
     * flip `autoFailover` and/or resize `standbyCount` with a real reconcile.
     */
    update(
        databaseId: string,
        input: DatabaseHaUpdateInput,
        actor: string | null = null
    ) {
        return this.exclusive(
            databaseId,
            'update high availability',
            Effect.gen({ self: this }, function* () {
                if (
                    input.standbyCount === undefined &&
                    input.autoFailover === undefined
                ) {
                    return yield* Effect.fail(
                        new RuntimeInvalid({
                            reason: 'No HA fields were provided to update: pass standbyCount and/or autoFailover',
                        })
                    )
                }
                const database = yield* this.loadDatabase(databaseId)
                if (database.engine !== 'postgres') {
                    return yield* Effect.fail(
                        new RuntimeHaUnsupported({
                            code: 'engine_unsupported',
                            reason: `engine_unsupported: streaming-replication high availability is not supported for '${database.engine}' databases`,
                        })
                    )
                }
                if (database.status === 'stopped') {
                    return yield* Effect.fail(
                        new RuntimeHaUnsupported({
                            code: 'not_running',
                            reason: 'Start the database before changing high availability',
                        })
                    )
                }
                const store = yield* HaStore
                const bundle = yield* store.findReplicaSet(databaseId)
                if (
                    bundle === null ||
                    bundle.set.topology !== 'replica-set' ||
                    bundle.set.status === 'disabled' ||
                    bundle.set.status === 'single-node'
                ) {
                    return yield* Effect.fail(
                        new RuntimeHaUnsupported({
                            code: 'invalid_topology',
                            reason: 'High availability is not enabled for this database; enable it before updating the policy or topology',
                        })
                    )
                }
                const nextStandbyCount =
                    input.standbyCount ?? bundle.set.standbyCount
                const nextAutoFailover =
                    input.autoFailover ?? bundle.set.autoFailover
                const resizing = nextStandbyCount !== bundle.set.standbyCount
                let plannedNodeIds: readonly string[] = []
                const docker = yield* DockerEngine
                if (resizing) {
                    const nodes: DockerodeNodeSummary[] =
                        yield* docker.swarmNodes
                            .list()
                            .pipe(Effect.catch(() => Effect.succeed([])))
                    const primaryMember =
                        bundle.members.find(
                            (member) => member.id === bundle.set.primaryMemberId
                        ) ??
                        bundle.members.find(
                            (member) => member.role === 'primary'
                        )
                    const preferredNodeId =
                        primaryMember?.nodeId ??
                        (yield* this.primaryNodeId(docker, database))
                    const planned = planHaTopology({
                        engine: database.engine,
                        standbyCount: nextStandbyCount,
                        nodes: nodes.map((node) => ({
                            id: node.ID,
                            ready: node.Status.State === 'ready',
                            availability: node.Spec.Availability,
                        })),
                        preferredNodeId,
                    })
                    if (!planned.ok) {
                        return yield* Effect.fail(
                            new RuntimeHaUnsupported({
                                code: planned.code,
                                reason: planned.reason,
                            })
                        )
                    }
                    plannedNodeIds = planned.nodeIds
                }
                const updated = yield* store.updateReplicaSet(bundle.set.id, {
                    standbyCount: nextStandbyCount,
                    autoFailover: nextAutoFailover,
                    lastError: null,
                })
                if (resizing) {
                    const converged = yield* this.converge(
                        docker,
                        database,
                        { set: updated, members: bundle.members },
                        nextStandbyCount,
                        plannedNodeIds
                    ).pipe(Effect.result)
                    if (Result.isFailure(converged)) {
                        const reason = safeHaError(
                            reasonOf(converged.failure),
                            database.password
                        )
                        yield* store.updateReplicaSet(updated.id, {
                            status: 'degraded',
                            lastError: reason,
                        })
                        yield* this.recordEventBestEffort({
                            replicaSetId: updated.id,
                            databaseId,
                            kind: 'update',
                            outcome: 'failed',
                            actor,
                            epoch: updated.leaseEpoch,
                            message: `HA update could not resize to ${String(nextStandbyCount)} standby${nextStandbyCount === 1 ? '' : 's'}: ${reason}`,
                        })
                        return yield* Effect.fail(
                            new RuntimeConflict({
                                reason: `High availability could not be updated: ${reason}`,
                            })
                        )
                    }
                }
                yield* this.recordEventBestEffort({
                    replicaSetId: updated.id,
                    databaseId,
                    kind: 'update',
                    outcome: 'succeeded',
                    actor,
                    epoch: updated.leaseEpoch,
                    message: `HA policy updated: ${String(nextStandbyCount)} standby${nextStandbyCount === 1 ? '' : 's'}, auto-failover ${nextAutoFailover ? 'on' : 'off'}`,
                })
                return yield* this.status(databaseId)
            })
        )
    }

    disable(databaseId: string) {
        return this.exclusive(
            databaseId,
            'disable high availability',
            Effect.gen({ self: this }, function* () {
                const database = yield* this.loadDatabase(databaseId)
                const store = yield* HaStore
                const bundle = yield* store.findReplicaSet(databaseId)
                if (bundle === null) {
                    return yield* this.status(databaseId)
                }
                if (
                    bundle.set.topology !== 'replica-set' ||
                    bundle.set.status === 'disabled'
                ) {
                    yield* store.updateReplicaSet(bundle.set.id, {
                        status: 'disabled',
                        topology:
                            bundle.set.topology === 'single-node'
                                ? 'single-node'
                                : 'replica-set',
                        autoFailover: false,
                        leaseOwnerMemberId: null,
                        leaseExpiresAt: null,
                        lastError: null,
                    })
                    return yield* this.status(databaseId)
                }
                const docker = yield* DockerEngine
                yield* store.updateReplicaSet(bundle.set.id, {
                    autoFailover: false,
                    leaseOwnerMemberId: null,
                    leaseExpiresAt: null,
                })
                const failures: string[] = []
                for (const member of bundle.members) {
                    if (member.role !== 'standby') continue
                    if (member.status === 'fenced') {
                        // A former primary holds a divergent timeline. Keep it
                        // fenced; only an explicit re-clone may restart it.
                        continue
                    }
                    const scaled = yield* docker.swarmServices
                        .scale(member.serviceName, 0)
                        .pipe(
                            Effect.as(true),
                            Effect.catchCause((cause) => {
                                return Effect.logWarning(
                                    `Standby ${member.serviceName} could not be stopped: ${reasonOf(cause)}`
                                ).pipe(Effect.as(false))
                            })
                        )
                    const tasks = yield* docker.swarmServices
                        .listTasks(member.serviceName)
                        .pipe(Effect.catch(() => Effect.succeed(null)))
                    const stopped =
                        scaled &&
                        tasks !== null &&
                        assertHaFenceConfirmed(
                            tasks.map((task) => ({
                                state: task.Status.State,
                                desiredState: task.DesiredState,
                            }))
                        ).ok
                    if (stopped) {
                        yield* store.updateMember(member.id, {
                            status: 'stopped',
                        })
                    } else {
                        failures.push(
                            `standby '${member.serviceName}' is still running`
                        )
                        yield* store.updateMember(member.id, {
                            status: 'degraded',
                        })
                    }
                }
                if (database.engine === 'postgres') {
                    const primary =
                        bundle.members.find(
                            (member) => member.id === bundle.set.primaryMemberId
                        ) ??
                        bundle.members.find(
                            (member) => member.role === 'primary'
                        )
                    if (primary !== undefined) {
                        const pitr = yield* (yield* PitrStore).findConfig(
                            databaseId
                        )
                        const baseSpec = buildManagedDatabaseSpec({
                            engine: database.engine,
                            serviceName: primary.serviceName,
                            image: database.image,
                            port: database.port,
                            volumeName: primary.volumeName,
                            databaseName: database.databaseName,
                            username: database.username,
                            password: database.password,
                            publicPort: activePublicPort(database, this.now()),
                            labels: {
                                'deployer.database_id': database.id,
                            },
                            ...(pitr?.enabled === true
                                ? {
                                      pitr: {
                                          archiveVolume: pitr.archiveVolume,
                                      },
                                  }
                                : {}),
                        })
                        // If the current primary is a promoted standby its
                        // Swarm name is immutable and differs from the stable
                        // endpoint. Keep the endpoint alias after disabling HA.
                        const spec = {
                            ...baseSpec,
                            // Disabling HA is not a start: a stopped database
                            // stays stopped.
                            replicas: database.status === 'running' ? 1 : 0,
                            networks: baseSpec.networks.map((network) => ({
                                ...network,
                                aliases: network.aliases.includes(
                                    bundle.set.endpoint
                                )
                                    ? network.aliases
                                    : [...network.aliases, bundle.set.endpoint],
                            })),
                        }
                        const reverted = yield* docker.swarmServices
                            .reconcile(spec)
                            .pipe(
                                Effect.as(true),
                                Effect.catchCause((cause) => {
                                    return Effect.logWarning(
                                        `The primary could not be returned to its non-HA spec: ${reasonOf(cause)}`
                                    ).pipe(Effect.as(false))
                                })
                            )
                        if (!reverted) {
                            failures.push(
                                'the primary service could not be returned to its non-HA spec'
                            )
                        }
                    }
                }
                const lastError =
                    failures.length === 0 ? null : failures.join('; ')
                yield* store.updateReplicaSet(bundle.set.id, {
                    status: lastError === null ? 'disabled' : 'failed',
                    topology: 'replica-set',
                    autoFailover: false,
                    leaseOwnerMemberId: null,
                    leaseExpiresAt: null,
                    lastError,
                })
                yield* this.recordEventBestEffort({
                    replicaSetId: bundle.set.id,
                    databaseId,
                    kind: 'disable',
                    outcome: lastError === null ? 'succeeded' : 'failed',
                    epoch: bundle.set.leaseEpoch,
                    message:
                        lastError === null
                            ? 'High availability disabled; the primary kept running and all volumes were kept'
                            : `High availability could not be disabled cleanly: ${lastError}`,
                })
                return yield* this.status(databaseId)
            })
        )
    }

    failover(
        databaseId: string,
        input: DatabaseHaFailoverInput | undefined,
        actor: string
    ) {
        return this.exclusive(
            databaseId,
            'fail over the database primary',
            Effect.gen({ self: this }, function* () {
                const confirmed = assertHaFailoverConfirmed(
                    input?.confirm ?? false
                )
                if (!confirmed.ok) {
                    return yield* Effect.fail(
                        new RuntimeHaUnsupported({
                            code: 'confirmation_required',
                            reason: confirmed.reason,
                        })
                    )
                }
                const database = yield* this.loadDatabase(databaseId)
                if (database.engine !== 'postgres') {
                    return yield* Effect.fail(
                        new RuntimeHaUnsupported({
                            code: 'invalid_engine',
                            reason: `engine_unsupported: a manual failover is only available for Postgres databases, not '${database.engine}'`,
                        })
                    )
                }
                if (database.status === 'stopped') {
                    return yield* Effect.fail(
                        new RuntimeHaUnsupported({
                            code: 'not_running',
                            reason: 'Start the database before failing it over',
                        })
                    )
                }
                const bundle = yield* this.loadBundle(databaseId)
                if (bundle === null) {
                    return yield* Effect.fail(
                        new RuntimeHaUnsupported({
                            code: 'invalid_topology',
                            reason: 'This database has no enabled replica set to fail over',
                        })
                    )
                }
                if (
                    bundle.set.topology !== 'replica-set' ||
                    bundle.set.status === 'disabled'
                ) {
                    return yield* Effect.fail(
                        new RuntimeHaUnsupported({
                            code: 'invalid_topology',
                            reason: 'This database has no enabled replica set to fail over',
                        })
                    )
                }
                return yield* this.performFailover({
                    database,
                    bundle,
                    actor,
                    ...(input?.targetMemberId === undefined
                        ? {}
                        : { requestedMemberId: input.targetMemberId }),
                    ...(input?.reason === undefined
                        ? {}
                        : { reason: input.reason }),
                    automatic: false,
                })
            })
        )
    }

    /**
     * The reconciler entry point. It is idempotent, guarded per database, and
     * never promotes unless automatic failover was explicitly enabled and the
     * primary has been unreachable past the grace period.
     */
    reconcile(databaseId: string) {
        return this.exclusive(
            databaseId,
            'reconcile high availability',
            Effect.gen({ self: this }, function* () {
                const database = yield* this.loadDatabase(databaseId)
                const store = yield* HaStore
                const bundle = yield* store.findReplicaSet(databaseId)
                if (
                    bundle === null ||
                    database.engine !== 'postgres' ||
                    bundle.set.topology !== 'replica-set' ||
                    bundle.set.status === 'disabled' ||
                    bundle.set.status === 'single-node' ||
                    bundle.set.status === 'failed'
                ) {
                    return yield* this.status(databaseId)
                }
                if (database.status !== 'running') {
                    // A stopped database must stay stopped: the sweep must not
                    // restart its members just because a replica set exists.
                    return yield* this.status(databaseId)
                }
                const docker = yield* DockerEngine
                const converged = yield* this.converge(
                    docker,
                    database,
                    bundle,
                    bundle.set.standbyCount,
                    []
                ).pipe(Effect.result)
                if (Result.isFailure(converged)) {
                    const reason = safeHaError(
                        reasonOf(converged.failure),
                        database.password
                    )
                    yield* store.updateReplicaSet(bundle.set.id, {
                        status: 'degraded',
                        lastError: reason,
                    })
                    yield* this.recordEventBestEffort({
                        replicaSetId: bundle.set.id,
                        databaseId,
                        kind: 'reconcile',
                        outcome: 'failed',
                        epoch: bundle.set.leaseEpoch,
                        message: reason,
                    })
                    return yield* this.status(databaseId)
                }
                const after = yield* store.findReplicaSet(databaseId)
                if (after === null) return yield* this.status(databaseId)
                const observed = yield* this.observeSet(
                    docker,
                    database,
                    after
                ).pipe(
                    Effect.catch(() =>
                        Effect.succeed({
                            set: after.set,
                            members: after.members,
                            observations: [],
                        })
                    )
                )
                const primary =
                    observed.members.find(
                        (member) => member.id === observed.set.primaryMemberId
                    ) ??
                    observed.members.find(
                        (member) => member.role === 'primary'
                    ) ??
                    null
                const primaryUnhealthy =
                    primary === null ||
                    (primary.status !== 'streaming' &&
                        (primary.lastSeenAt === null ||
                            this.now().getTime() -
                                primary.lastSeenAt.getTime() >
                                HA_FAILOVER_GRACE_MS))
                if (
                    observed.set.autoFailover &&
                    primaryUnhealthy &&
                    primary !== null
                ) {
                    const candidate = selectHaPromotionCandidate({
                        standbys: observed.members.filter(
                            (member) => member.role === 'standby'
                        ),
                        observations: observed.observations,
                        primaryLastLsn: primary.lastLsn,
                        now: this.now(),
                    })
                    if (candidate.ok) {
                        const failover = yield* this.performFailover({
                            database,
                            bundle: {
                                set: observed.set,
                                members: observed.members,
                            },
                            actor: 'auto',
                            automatic: true,
                            reason: 'the primary was unreachable past the failover grace period',
                        }).pipe(Effect.result)
                        if (Result.isFailure(failover)) {
                            yield* this.recordEventBestEffort({
                                replicaSetId: observed.set.id,
                                databaseId,
                                kind: 'failover',
                                outcome: 'failed',
                                epoch: observed.set.leaseEpoch,
                                message: safeHaError(
                                    reasonOf(failover.failure),
                                    database.password
                                ),
                            })
                        }
                    }
                }
                return yield* this.status(databaseId)
            })
        )
    }

    // ── Loading ──────────────────────────────────────────────────────────────

    private loadDatabase(databaseId: string) {
        return Effect.gen(function* () {
            const store = yield* HaStore
            const database = yield* store.findDatabase(databaseId)
            if (database === null) {
                return yield* Effect.fail(
                    new RuntimeNotFound({
                        reason: `Managed database "${databaseId}" was not found`,
                    })
                )
            }
            return database
        })
    }

    private loadBundle(databaseId: string) {
        return Effect.gen(function* () {
            const store = yield* HaStore
            return yield* store.findReplicaSet(databaseId)
        })
    }

    private lastEvent(databaseId: string) {
        return Effect.gen(function* () {
            const store = yield* HaStore
            const events = yield* store.listEvents(databaseId, 1)
            return events[0] ?? null
        })
    }

    private statusOf(
        database: HaDatabaseRecord,
        bundle: ObservedBundle,
        lastEvent: DatabaseHaEvent | null
    ): DatabaseHaStatusResponse {
        return buildHaStatus({
            databaseId: database.id,
            engine: database.engine,
            endpoint: bundle.set.endpoint,
            set: bundle.set,
            members: bundle.members.map(toHaMemberDto),
            lastEvent,
            now: this.now(),
        })
    }

    private recordEventBestEffort(input: HaEventInput) {
        return Effect.gen({ self: this }, function* () {
            const store = yield* HaStore
            return yield* store
                .recordEvent(input)
                .pipe(
                    Effect.catchCause((cause) =>
                        Effect.logWarning(
                            `The HA audit event could not be recorded: ${reasonOf(cause)}`
                        ).pipe(Effect.as(null))
                    )
                )
        })
    }

    // ── Convergence ──────────────────────────────────────────────────────────

    private converge(
        docker: DockerEngineShape,
        database: HaDatabaseRecord,
        bundle: HaReplicaSetBundle,
        standbyCount: number,
        plannedNodeIds: readonly string[]
    ) {
        return Effect.gen({ self: this }, function* () {
            const store = yield* HaStore
            const pitrStore = yield* PitrStore
            yield* docker.networks.ensureOverlay({
                name: MANAGED_DATABASE_OVERLAY,
                driver: 'overlay',
                attachable: true,
                ingress: false,
                labels: { 'deployer.managed': 'true' },
                enableIpv6: false,
            })
            const configReady = yield* this.ensureHaConfig(docker)
            if (!configReady) {
                return yield* Effect.fail(
                    new RuntimeConflict({
                        reason: 'The HA replication HBA config could not be created',
                    })
                )
            }
            const pitr = yield* pitrStore.findConfig(database.id)
            const pitrInput =
                pitr?.enabled === true
                    ? { archiveVolume: pitr.archiveVolume }
                    : undefined
            const members = yield* store.listMembers(bundle.set.id)
            let primary =
                members.find(
                    (member) => member.id === bundle.set.primaryMemberId
                ) ?? members.find((member) => member.role === 'primary')
            if (primary === undefined) {
                primary = yield* store.insertMember({
                    replicaSetId: bundle.set.id,
                    databaseId: database.id,
                    role: 'primary',
                    status: 'provisioning',
                    serviceName: managedDatabaseTargetServiceName(database),
                    volumeName: database.volumeName,
                    endpoint: bundle.set.endpoint,
                    nodeId:
                        plannedNodeIds[0] ??
                        (yield* this.primaryNodeId(docker, database)),
                })
                yield* store.updateReplicaSet(bundle.set.id, {
                    primaryMemberId: primary.id,
                })
            }
            const primaryNodeId =
                primary.nodeId ??
                plannedNodeIds[0] ??
                (yield* this.serviceNodeId(docker, primary.serviceName))
            if (primaryNodeId !== null && primaryNodeId !== primary.nodeId) {
                primary = yield* store.updateMember(primary.id, {
                    nodeId: primaryNodeId,
                })
            }
            const usedNodes = new Set(
                members.flatMap((member) =>
                    member.nodeId === null ? [] : [member.nodeId]
                )
            )
            if (primaryNodeId !== null) usedNodes.add(primaryNodeId)
            const aliases =
                primary.serviceName === bundle.set.endpoint
                    ? []
                    : [bundle.set.endpoint]
            yield* docker.swarmServices.reconcile(
                buildHaPrimarySpec({
                    databaseId: database.id,
                    replicaSetId: bundle.set.id,
                    serviceName: primary.serviceName,
                    image: database.image,
                    port: database.port,
                    volumeName: primary.volumeName,
                    databaseName: database.databaseName,
                    username: database.username,
                    password: database.password,
                    publicPort: activePublicPort(database, this.now()),
                    nodeId: primary.nodeId,
                    aliases,
                    labels: { 'deployer.database_id': database.id },
                    ...(pitrInput === undefined ? {} : { pitr: pitrInput }),
                })
            )

            const existingStandbys = members.filter(
                (member) => member.role === 'standby'
            )
            const nonFencedStandbys = existingStandbys.filter(
                (member) => member.status !== 'fenced'
            )
            const desiredStandbys = nonFencedStandbys.slice(0, standbyCount)
            for (const standby of nonFencedStandbys.slice(standbyCount)) {
                yield* docker.swarmServices
                    .scale(standby.serviceName, 0)
                    .pipe(Effect.ignore)
                yield* store.updateMember(standby.id, { status: 'stopped' })
            }
            const usedOrdinals = new Set<number>()
            for (const member of members) {
                const ordinal = parseStandbyOrdinal(member.serviceName)
                if (ordinal !== null) usedOrdinals.add(ordinal)
            }
            while (desiredStandbys.length < standbyCount) {
                let ordinal = 1
                while (usedOrdinals.has(ordinal)) ordinal += 1
                usedOrdinals.add(ordinal)
                const serviceName = haStandbyServiceName(
                    bundle.set.endpoint,
                    ordinal
                )
                const volumeName = haStandbyVolumeName(database.id, ordinal)
                const nodeId =
                    plannedNodeIds.find(
                        (node) =>
                            node !== primary.nodeId && !usedNodes.has(node)
                    ) ??
                    (yield* this.nextStandbyNodeId(
                        docker,
                        usedNodes,
                        primary.nodeId
                    ))
                if (nodeId === null) {
                    yield* store.updateReplicaSet(bundle.set.id, {
                        lastError:
                            'No eligible node is free for a standby; the replica set is degraded rather than co-locating members',
                    })
                    break
                }
                const created = yield* store.insertMember({
                    replicaSetId: bundle.set.id,
                    databaseId: database.id,
                    role: 'standby',
                    status: 'provisioning',
                    serviceName,
                    volumeName,
                    endpoint: serviceName,
                    nodeId,
                })
                usedNodes.add(nodeId)
                desiredStandbys.push(created)
            }
            for (const standby of desiredStandbys) {
                yield* docker.volumes.ensure(standby.volumeName)
                let current = standby
                if (current.clonedAt === null) {
                    yield* store.updateMember(current.id, {
                        status: 'cloning',
                    })
                    const cloned = yield* this.cloneStandby(
                        docker,
                        database,
                        primary.serviceName,
                        current.serviceName,
                        current.volumeName
                    )
                    if (!cloned.ok) {
                        yield* store.updateMember(current.id, {
                            status: 'failed',
                        })
                        const reason = safeHaError(
                            cloned.error,
                            database.password
                        )
                        yield* store.updateReplicaSet(bundle.set.id, {
                            lastError: `Standby ${current.serviceName} could not be cloned: ${reason}`,
                        })
                        continue
                    }
                    current = yield* store.updateMember(current.id, {
                        status: 'provisioning',
                        clonedAt: this.now(),
                    })
                }
                const reconciled = yield* docker.swarmServices
                    .reconcile(
                        buildHaStandbySpec({
                            databaseId: database.id,
                            replicaSetId: bundle.set.id,
                            serviceName: current.serviceName,
                            image: database.image,
                            port: database.port,
                            volumeName: current.volumeName,
                            databaseName: database.databaseName,
                            username: database.username,
                            password: database.password,
                            nodeId: current.nodeId,
                            labels: {
                                'deployer.database_id': database.id,
                            },
                            primaryHost: primary.serviceName,
                            primaryPort: database.port,
                            applicationName: current.serviceName,
                        })
                    )
                    .pipe(Effect.result)
                if (Result.isFailure(reconciled)) {
                    yield* store.updateMember(current.id, {
                        status: 'failed',
                    })
                    yield* store.updateReplicaSet(bundle.set.id, {
                        lastError: `Standby ${current.serviceName} could not be scheduled: ${safeHaError(reasonOf(reconciled.failure), database.password)}`,
                    })
                }
            }
            const allMembers = yield* store.listMembers(bundle.set.id)
            assertHaDistinctVolumes(
                allMembers.map((member) => member.volumeName)
            )
            if (
                primary.serviceName !==
                    managedDatabaseTargetServiceName(database) ||
                primary.volumeName !== database.volumeName
            ) {
                yield* store.updateDatabaseTarget(database.id, {
                    volumeName: primary.volumeName,
                    primaryServiceName: primary.serviceName,
                })
            }
            // The writable member owns the lease. It is renewed ONLY while the
            // primary is actually running: renewing for a dead primary would
            // keep the lease alive forever and starve automatic failover. An
            // unexpired lease held by another member is left alone.
            const primaryRunning =
                (yield* this.runningContainerId(
                    docker,
                    primary.serviceName
                )) !== null
            if (primaryRunning) {
                yield* store
                    .acquireLease(bundle.set.id, primary.id, HA_LEASE_TTL_MS)
                    .pipe(Effect.ignore)
            }
            const roleReady = yield* this.ensureReplicationRole(
                docker,
                database,
                primary.serviceName
            )
            if (!roleReady) {
                yield* store.updateReplicaSet(bundle.set.id, {
                    lastError:
                        'The replication role is not ready yet; the reconciler will retry',
                })
            }
            const refreshedSet =
                (yield* store.findReplicaSetById(bundle.set.id)) ?? bundle.set
            const refreshedMembers = yield* store.listMembers(bundle.set.id)
            return {
                set: refreshedSet,
                members: refreshedMembers,
            } satisfies HaReplicaSetBundle
        })
    }

    private ensureHaConfig(docker: DockerEngineShape) {
        return docker.swarmConfigs.inspect(HA_PG_HBA_CONFIG_NAME).pipe(
            Effect.as(true),
            Effect.catchTag('DockerNotFound', () =>
                docker.swarmConfigs
                    .create({
                        name: HA_PG_HBA_CONFIG_NAME,
                        data: HA_PG_HBA_CONTENT,
                        labels: { 'deployer.managed': 'true' },
                    })
                    .pipe(
                        Effect.as(true),
                        // A concurrent database may have created the shared
                        // config first: re-inspect before reporting failure.
                        Effect.catch(() =>
                            docker.swarmConfigs
                                .inspect(HA_PG_HBA_CONFIG_NAME)
                                .pipe(
                                    Effect.as(true),
                                    Effect.catch(() => Effect.succeed(false))
                                )
                        )
                    )
            ),
            Effect.catch(() => Effect.succeed(false))
        )
    }

    private cloneStandby(
        docker: DockerEngineShape,
        database: HaDatabaseRecord,
        primaryHost: string,
        applicationName: string,
        volumeName: string
    ): Effect.Effect<
        { readonly ok: true } | { readonly ok: false; readonly error: string }
    > {
        return Effect.gen({ self: this }, function* () {
            const conninfo = haPrimaryConninfo({
                host: primaryHost,
                port: database.port,
                user: HA_REPLICATION_USER,
                applicationName,
            })
            const result = yield* this.runOneShot(docker, {
                Image: database.image,
                Env: [
                    `PGPASSWORD=${database.password}`,
                    `PGDATA=${DATABASE_DATA_PATHS.postgres}`,
                    'PGCONNECT_TIMEOUT=15',
                    'PGAPPNAME=deployer-ha-clone',
                ],
                Cmd: haCloneCommand(conninfo),
                Labels: {
                    'deployer.command': 'ha-standby-clone',
                    'deployer.database_id': database.id,
                },
                HostConfig: {
                    AutoRemove: false,
                    NetworkMode: MANAGED_DATABASE_OVERLAY,
                    Mounts: [
                        {
                            Type: 'volume',
                            Source: volumeName,
                            Target: DATABASE_DATA_PATHS.postgres,
                            ReadOnly: false,
                        },
                    ],
                },
                Tty: false,
            }).pipe(Effect.result)
            if (Result.isFailure(result)) {
                return {
                    ok: false,
                    error: safeHaError(
                        reasonOf(result.failure),
                        database.password
                    ),
                }
            }
            if (result.success.exitCode !== 0) {
                return {
                    ok: false,
                    error: safeHaError(
                        result.success.output,
                        database.password
                    ),
                }
            }
            return { ok: true }
        })
    }

    private ensureReplicationRole(
        docker: DockerEngineShape,
        database: HaDatabaseRecord,
        serviceName: string
    ) {
        return Effect.gen({ self: this }, function* () {
            const containerId = yield* this.runningContainerId(
                docker,
                serviceName
            )
            if (containerId === null) return false
            const result = yield* docker.exec
                .capture(
                    containerId,
                    haReplicationRoleCommand(),
                    HA_REPLICATION_ROLE_SCRIPT
                )
                .pipe(Effect.catch(() => Effect.succeed(null)))
            if (result?.exitCode !== 0) {
                yield* Effect.logWarning(
                    `The replication role on ${serviceName} is not ready: ${safeHaError(
                        result?.output ?? '',
                        database.password
                    )}`
                )
                return false
            }
            return true
        })
    }

    // ── Observation ──────────────────────────────────────────────────────────

    private observeSet(
        docker: DockerEngineShape,
        database: HaDatabaseRecord,
        bundle: HaReplicaSetBundle
    ) {
        return Effect.gen({ self: this }, function* () {
            const store = yield* HaStore
            const now = this.now()
            const primary =
                bundle.members.find(
                    (member) => member.id === bundle.set.primaryMemberId
                ) ??
                bundle.members.find((member) => member.role === 'primary') ??
                null
            const primaryContainer =
                primary === null
                    ? null
                    : yield* this.runningContainerId(
                          docker,
                          primary.serviceName
                      )
            let primaryObservation: ReturnType<
                typeof parseHaPrimaryObservation
            > = null
            if (primaryContainer !== null) {
                const result = yield* docker.exec
                    .capture(
                        primaryContainer,
                        haPsqlCommand(HA_PRIMARY_OBSERVATION_SQL)
                    )
                    .pipe(Effect.catch(() => Effect.succeed(null)))
                if (result !== null && result.exitCode === 0) {
                    primaryObservation = parseHaPrimaryObservation(
                        result.output
                    )
                }
            }
            const primaryLsn =
                primaryObservation?.currentLsn ?? primary?.lastLsn ?? null
            const updated: HaMemberRecord[] = []
            const observations: HaPromotionObservation[] = []
            for (const member of bundle.members) {
                if (member.role === 'primary') {
                    const running = primaryContainer !== null
                    const inRecovery = primaryObservation?.inRecovery ?? null
                    const health = classifyHaMember({
                        role: 'primary',
                        storedStatus: member.status,
                        running,
                        inRecovery,
                        lagBytes: 0,
                        lagSeconds: 0,
                    })
                    const row = yield* store.updateMember(member.id, {
                        status: health.status,
                        lastLsn: primaryLsn ?? member.lastLsn,
                        replayLsn: primaryLsn ?? member.replayLsn,
                        lagBytes: 0,
                        lagSeconds: 0,
                        leaseEpoch: bundle.set.leaseEpoch,
                        lastSeenAt: running ? now : member.lastSeenAt,
                    })
                    updated.push(row)
                    continue
                }
                const containerId = yield* this.runningContainerId(
                    docker,
                    member.serviceName
                )
                const running = containerId !== null
                let standbyObservation: HaStandbyObservation | null = null
                if (containerId !== null) {
                    const result = yield* docker.exec
                        .capture(
                            containerId,
                            haPsqlCommand(HA_STANDBY_OBSERVATION_SQL)
                        )
                        .pipe(Effect.catch(() => Effect.succeed(null)))
                    if (result !== null && result.exitCode === 0) {
                        standbyObservation = parseHaStandbyObservation(
                            result.output
                        )
                    }
                }
                const replayLsn =
                    standbyObservation?.replayLsn ?? member.replayLsn
                const lagBytes =
                    lsnLagBytes(primaryLsn, replayLsn) ?? member.lagBytes
                const lagSeconds =
                    replayLagSeconds(
                        standbyObservation?.replayAt ?? null,
                        now
                    ) ?? member.lagSeconds
                const health = classifyHaMember({
                    role: 'standby',
                    storedStatus: member.status,
                    running,
                    inRecovery: standbyObservation?.inRecovery ?? null,
                    lagBytes,
                    lagSeconds,
                })
                const row = yield* store.updateMember(member.id, {
                    status: health.status,
                    lastLsn: primaryLsn ?? member.lastLsn,
                    replayLsn,
                    lagBytes,
                    lagSeconds,
                    leaseEpoch: bundle.set.leaseEpoch,
                    lastSeenAt: running ? now : member.lastSeenAt,
                })
                updated.push(row)
                observations.push({
                    memberId: member.id,
                    running,
                    inRecovery: standbyObservation?.inRecovery ?? false,
                    replayLsn,
                    lastSeenAt: running ? now : member.lastSeenAt,
                    lagSeconds,
                })
            }
            const evaluator = { ...bundle.set, status: 'active' as const }
            const evaluated = buildHaStatus({
                databaseId: database.id,
                engine: database.engine,
                endpoint: bundle.set.endpoint,
                set: evaluator,
                members: updated.map(toHaMemberDto),
                lastEvent: null,
                now,
            })
            let set = bundle.set
            if (
                set.status === 'enabling' ||
                set.status === 'active' ||
                set.status === 'degraded'
            ) {
                const failed =
                    updated.some((member) => member.status === 'failed') ||
                    set.lastError !== null
                const nextStatus =
                    evaluated.status === 'active'
                        ? ('active' as const)
                        : set.status === 'enabling' && !failed
                          ? ('enabling' as const)
                          : ('degraded' as const)
                if (nextStatus !== set.status) {
                    set = yield* store.updateReplicaSet(set.id, {
                        status: nextStatus,
                    })
                }
            }
            return { set, members: updated, observations }
        })
    }

    // ── Failover ─────────────────────────────────────────────────────────────

    private performFailover(input: {
        readonly database: HaDatabaseRecord
        readonly bundle: HaReplicaSetBundle
        readonly actor: string
        readonly requestedMemberId?: string
        readonly reason?: string
        readonly automatic: boolean
    }) {
        return Effect.gen({ self: this }, function* () {
            const docker = yield* DockerEngine
            const store = yield* HaStore
            const observed = yield* this.observeSet(
                docker,
                input.database,
                input.bundle
            )
            let set = observed.set
            const primary =
                observed.members.find(
                    (member) => member.id === set.primaryMemberId
                ) ??
                observed.members.find((member) => member.role === 'primary') ??
                null
            const standbys = observed.members.filter(
                (member) => member.role === 'standby'
            )
            const selection = selectHaPromotionCandidate({
                standbys,
                observations: observed.observations,
                ...(input.requestedMemberId === undefined
                    ? {}
                    : { requestedMemberId: input.requestedMemberId }),
                primaryLastLsn: primary?.lastLsn ?? null,
                now: this.now(),
            })
            if (!selection.ok) {
                yield* this.recordEventBestEffort({
                    replicaSetId: set.id,
                    databaseId: input.database.id,
                    kind: 'failover',
                    outcome: 'refused',
                    actor: input.actor,
                    epoch: set.leaseEpoch,
                    fromPrimaryMemberId: primary?.id ?? null,
                    message: selection.reason,
                })
                return yield* Effect.fail(
                    new RuntimeHaRefused({
                        code: 'no_candidate',
                        reason: selection.reason,
                        epoch: set.leaseEpoch,
                    })
                )
            }
            const candidate = standbys.find(
                (member) => member.id === selection.memberId
            )
            if (candidate === undefined) {
                return yield* Effect.fail(
                    new RuntimeHaRefused({
                        code: 'no_candidate',
                        reason: 'The promotion candidate disappeared during the failover',
                        epoch: set.leaseEpoch,
                    })
                )
            }
            const leaseDecision = decideHaLease({
                lease: {
                    ownerMemberId: set.leaseOwnerMemberId,
                    epoch: set.leaseEpoch,
                    expiresAt: set.leaseExpiresAt,
                },
                candidateMemberId: candidate.id,
                now: this.now(),
                ttlMs: HA_LEASE_TTL_MS,
            })
            let acquired: HaReplicaSetRecord | null = null
            let transferAfterFence = false
            if (leaseDecision.ok) {
                acquired = yield* store.acquireLease(
                    set.id,
                    candidate.id,
                    HA_LEASE_TTL_MS
                )
                if (acquired === null) {
                    const holder = yield* store.findReplicaSetById(set.id)
                    yield* this.recordEventBestEffort({
                        replicaSetId: set.id,
                        databaseId: input.database.id,
                        kind: 'lease_refused',
                        outcome: 'refused',
                        actor: input.actor,
                        epoch: holder?.leaseEpoch ?? set.leaseEpoch,
                        fromPrimaryMemberId: primary?.id ?? null,
                        toPrimaryMemberId: candidate.id,
                        message: `The writable-primary lease is held by '${holder?.leaseOwnerMemberId ?? 'another supervisor'}'`,
                    })
                    return yield* Effect.fail(
                        new RuntimeHaRefused({
                            code: 'lease_not_held',
                            reason: `Member '${candidate.serviceName}' could not acquire the writable-primary lease; promotion is refused`,
                            epoch: holder?.leaseEpoch ?? set.leaseEpoch,
                        })
                    )
                }
            } else if (
                !input.automatic &&
                primary !== null &&
                leaseDecision.holderMemberId === primary.id
            ) {
                // A manual failover may transfer the lease from the live
                // primary ONLY after that primary is fenced. Automatic
                // failover never takes this path: it waits for expiry.
                transferAfterFence = true
            } else {
                yield* this.recordEventBestEffort({
                    replicaSetId: set.id,
                    databaseId: input.database.id,
                    kind: 'lease_refused',
                    outcome: 'refused',
                    actor: input.actor,
                    epoch: leaseDecision.epoch,
                    fromPrimaryMemberId: primary?.id ?? null,
                    toPrimaryMemberId: candidate.id,
                    message: leaseDecision.reason,
                })
                return yield* Effect.fail(
                    new RuntimeHaRefused({
                        code: 'lease_not_held',
                        reason: leaseDecision.reason,
                        epoch: leaseDecision.epoch,
                    })
                )
            }

            let fencing: 'stopped' | 'read-only' | 'none' = 'none'
            if (primary !== null && primary.id !== candidate.id) {
                const fence = yield* this.fencePrimary(docker, primary)
                if (!fence.ok) {
                    if (acquired !== null) {
                        yield* store
                            .releaseLease(set.id, candidate.id)
                            .pipe(Effect.ignore)
                    }
                    yield* this.recordEventBestEffort({
                        replicaSetId: set.id,
                        databaseId: input.database.id,
                        kind: 'fence',
                        outcome: 'failed',
                        actor: input.actor,
                        epoch: acquired?.leaseEpoch ?? set.leaseEpoch,
                        fromPrimaryMemberId: primary.id,
                        toPrimaryMemberId: candidate.id,
                        message: fence.reason,
                    })
                    yield* store.updateReplicaSet(set.id, {
                        status: 'degraded',
                        lastError: fence.reason,
                    })
                    return yield* Effect.fail(
                        new RuntimeHaRefused({
                            code: 'fence_failed',
                            reason: fence.reason,
                            epoch: acquired?.leaseEpoch ?? set.leaseEpoch,
                        })
                    )
                }
                fencing = fence.mode
                // The fenced service must release the published port and the
                // stable DNS alias before the promoted service claims them.
                // It stays at zero replicas; its volume is kept for re-clone.
                yield* docker.swarmServices
                    .reconcile({
                        ...buildHaStandbySpec({
                            databaseId: input.database.id,
                            replicaSetId: set.id,
                            serviceName: primary.serviceName,
                            image: input.database.image,
                            port: input.database.port,
                            volumeName: primary.volumeName,
                            databaseName: input.database.databaseName,
                            username: input.database.username,
                            password: input.database.password,
                            nodeId: primary.nodeId,
                            labels: {
                                'deployer.database_id': input.database.id,
                            },
                            primaryHost: candidate.serviceName,
                            primaryPort: input.database.port,
                            applicationName: primary.serviceName,
                        }),
                        replicas: 0,
                    })
                    .pipe(
                        Effect.catchCause((cause) =>
                            Effect.logWarning(
                                `The fenced primary ${primary.serviceName} could not be retired from the writable endpoint: ${reasonOf(cause)}`
                            )
                        )
                    )
            }
            if (transferAfterFence) {
                acquired = yield* store.forceAcquireLease(
                    set.id,
                    candidate.id,
                    primary?.id ?? null,
                    HA_LEASE_TTL_MS
                )
                if (acquired === null) {
                    yield* this.rollbackFencedPrimary(docker, primary, fencing)
                    yield* this.recordEventBestEffort({
                        replicaSetId: set.id,
                        databaseId: input.database.id,
                        kind: 'lease_refused',
                        outcome: 'refused',
                        actor: input.actor,
                        epoch: set.leaseEpoch,
                        fromPrimaryMemberId: primary?.id ?? null,
                        toPrimaryMemberId: candidate.id,
                        message:
                            'The lease transfer did not win the compare-and-swap; the old primary was restored',
                    })
                    yield* store.updateReplicaSet(set.id, {
                        status: 'degraded',
                        lastError:
                            'The lease transfer did not win the compare-and-swap',
                    })
                    return yield* Effect.fail(
                        new RuntimeHaRefused({
                            code: 'lease_not_held',
                            reason: 'The lease transfer did not win the compare-and-swap; promotion is refused',
                            epoch: set.leaseEpoch,
                        })
                    )
                }
            }
            if (acquired === null) {
                return yield* Effect.fail(
                    new RuntimeHaRefused({
                        code: 'lease_not_held',
                        reason: 'No writable-primary lease was acquired; promotion is refused',
                        epoch: set.leaseEpoch,
                    })
                )
            }
            const epoch = acquired.leaseEpoch
            const leaseOwned = assertHaLeaseOwned({
                lease: {
                    ownerMemberId: acquired.leaseOwnerMemberId,
                    epoch: acquired.leaseEpoch,
                    expiresAt: acquired.leaseExpiresAt,
                },
                memberId: candidate.id,
                epoch,
                now: this.now(),
            })
            if (!leaseOwned.ok) {
                return yield* Effect.fail(
                    new RuntimeHaRefused({
                        code: 'lease_not_held',
                        reason: leaseOwned.reason,
                        epoch,
                    })
                )
            }
            if (primary !== null && primary.id !== candidate.id) {
                yield* store.updateMember(primary.id, {
                    role: 'standby',
                    status: 'fenced',
                    leaseEpoch: epoch,
                })
            }

            const pitr = yield* (yield* PitrStore).findConfig(input.database.id)
            const prepared = yield* docker.swarmServices
                .reconcile(
                    buildHaPrimarySpec({
                        databaseId: input.database.id,
                        replicaSetId: set.id,
                        serviceName: candidate.serviceName,
                        image: input.database.image,
                        port: input.database.port,
                        volumeName: candidate.volumeName,
                        databaseName: input.database.databaseName,
                        username: input.database.username,
                        password: input.database.password,
                        publicPort: activePublicPort(
                            input.database,
                            this.now()
                        ),
                        nodeId: candidate.nodeId,
                        aliases: [set.endpoint],
                        labels: { 'deployer.database_id': input.database.id },
                        ...(pitr?.enabled === true
                            ? {
                                  pitr: {
                                      archiveVolume: pitr.archiveVolume,
                                  },
                              }
                            : {}),
                    })
                )
                .pipe(Effect.result)
            if (Result.isFailure(prepared)) {
                const reason = safeHaError(
                    reasonOf(prepared.failure),
                    input.database.password
                )
                yield* this.rollbackFencedPrimary(docker, primary, fencing)
                if (primary !== null) {
                    yield* store
                        .updateMember(primary.id, {
                            role: 'primary',
                            status: 'degraded',
                            leaseEpoch: epoch,
                        })
                        .pipe(Effect.ignore)
                }
                yield* store
                    .releaseLease(set.id, candidate.id)
                    .pipe(Effect.ignore)
                yield* store.updateReplicaSet(set.id, {
                    status: 'degraded',
                    lastError: `The new primary could not be prepared: ${reason}`,
                })
                yield* this.recordEventBestEffort({
                    replicaSetId: set.id,
                    databaseId: input.database.id,
                    kind: 'promotion',
                    outcome: 'failed',
                    actor: input.actor,
                    epoch,
                    fromPrimaryMemberId: primary?.id ?? null,
                    toPrimaryMemberId: candidate.id,
                    message: `The new primary could not be prepared: ${reason}`,
                })
                return yield* Effect.fail(
                    new RuntimeHaRefused({
                        code: 'promotion_failed',
                        reason: `The new primary could not be prepared: ${reason}`,
                        epoch,
                    })
                )
            }
            const containerId = yield* this.waitForRunning(
                docker,
                candidate.serviceName
            )
            if (containerId === null) {
                yield* this.rollbackFencedPrimary(docker, primary, fencing)
                if (primary !== null) {
                    yield* store
                        .updateMember(primary.id, {
                            role: 'primary',
                            status: 'degraded',
                            leaseEpoch: epoch,
                        })
                        .pipe(Effect.ignore)
                }
                yield* store
                    .releaseLease(set.id, candidate.id)
                    .pipe(Effect.ignore)
                yield* store.updateReplicaSet(set.id, {
                    status: 'degraded',
                    lastError:
                        'The promotion candidate never started; the old primary was restored',
                })
                return yield* Effect.fail(
                    new RuntimeHaRefused({
                        code: 'promotion_failed',
                        reason: 'The promotion candidate never started; the old primary was restored',
                        epoch,
                    })
                )
            }
            yield* docker.exec
                .capture(containerId, haPsqlCommand(HA_PROMOTE_SQL))
                .pipe(Effect.ignore)
            const inRecovery = yield* this.waitForPromotion(docker, containerId)
            const probe = yield* docker.exec
                .capture(containerId, haPsqlCommand(HA_WRITE_PROBE_SQL))
                .pipe(Effect.catch(() => Effect.succeed(null)))
            const verified = assertHaPromotionVerified({
                inRecovery,
                writeExitCode: probe?.exitCode ?? -1,
            })
            if (!verified.ok) {
                // If the candidate is already out of recovery it is writable.
                // Restoring the old primary would create the split-brain this
                // tier exists to prevent, so keep it fenced and report failure.
                if (inRecovery !== false) {
                    yield* this.rollbackFencedPrimary(docker, primary, fencing)
                    if (primary !== null) {
                        yield* store
                            .updateMember(primary.id, {
                                role: 'primary',
                                status: 'degraded',
                                leaseEpoch: epoch,
                            })
                            .pipe(Effect.ignore)
                    }
                    yield* store
                        .releaseLease(set.id, candidate.id)
                        .pipe(Effect.ignore)
                    yield* store.updateReplicaSet(set.id, {
                        status: 'degraded',
                        lastError: verified.reason,
                    })
                } else {
                    // The candidate is writable. Keep it as the registered
                    // primary and keep the lease with it; a write-probe failure
                    // is a defect to investigate, not a reason to un-fence the
                    // old primary.
                    yield* store.updateMember(candidate.id, {
                        role: 'primary',
                        status: 'degraded',
                        leaseEpoch: epoch,
                        lastSeenAt: this.now(),
                    })
                    yield* store.updateReplicaSet(set.id, {
                        status: 'failed',
                        primaryMemberId: candidate.id,
                        leaseOwnerMemberId: candidate.id,
                        leaseEpoch: epoch,
                        leaseExpiresAt: acquired.leaseExpiresAt,
                        lastError: verified.reason,
                    })
                }
                yield* this.recordEventBestEffort({
                    replicaSetId: set.id,
                    databaseId: input.database.id,
                    kind: 'promotion',
                    outcome: 'failed',
                    actor: input.actor,
                    epoch,
                    fromPrimaryMemberId: primary?.id ?? null,
                    toPrimaryMemberId: candidate.id,
                    message: verified.reason,
                })
                return yield* Effect.fail(
                    new RuntimeHaRefused({
                        code: 'promotion_failed',
                        reason: verified.reason,
                        epoch,
                    })
                )
            }

            const timelineReading = yield* docker.exec
                .capture(containerId, haPsqlCommand(HA_TIMELINE_SQL))
                .pipe(Effect.catch(() => Effect.succeed(null)))
            const timeline =
                timelineReading?.exitCode === 0
                    ? parseHaTimeline(timelineReading.output)
                    : null
            const promotedAt = this.now()
            const promoted = yield* store.updateMember(candidate.id, {
                role: 'primary',
                status: 'streaming',
                leaseEpoch: epoch,
                lastSeenAt: promotedAt,
            })
            const previousPrimary =
                primary !== null && primary.id !== candidate.id
                    ? yield* store.updateMember(primary.id, {
                          role: 'standby',
                          status: 'fenced',
                          leaseEpoch: epoch,
                      })
                    : null
            set = yield* store.updateReplicaSet(set.id, {
                status: 'active',
                topology: 'replica-set',
                primaryMemberId: candidate.id,
                leaseOwnerMemberId: candidate.id,
                leaseEpoch: epoch,
                leaseExpiresAt: acquired.leaseExpiresAt,
                lastFailoverAt: promotedAt,
                lastError: null,
            })
            yield* store
                .updateDatabaseTarget(input.database.id, {
                    volumeName: candidate.volumeName,
                    primaryServiceName: candidate.serviceName,
                })
                .pipe(
                    Effect.catchCause((cause) =>
                        Effect.logWarning(
                            `The writable member pointer could not be saved: ${reasonOf(cause)}`
                        )
                    )
                )
            const auditEventId = randomUUID()
            const safeReason =
                input.reason === undefined
                    ? ''
                    : safeHaError(input.reason, input.database.password)
            const message = [
                `Promoted standby '${candidate.serviceName}' to primary at lease epoch ${String(epoch)}`,
                previousPrimary === null
                    ? 'no previous primary was running'
                    : `the old primary '${previousPrimary.serviceName}' was ${fencing}`,
                `data-loss window <= ${String(selection.dataLossBytes)} bytes`,
                safeReason === '' ? '' : `reason: ${safeReason}`,
            ]
                .filter((part) => part !== '')
                .join('; ')
            yield* this.recordEventBestEffort({
                id: auditEventId,
                replicaSetId: set.id,
                databaseId: input.database.id,
                kind: 'failover',
                outcome: 'succeeded',
                actor: input.actor,
                epoch,
                timeline,
                fromPrimaryMemberId: previousPrimary?.id ?? null,
                toPrimaryMemberId: candidate.id,
                dataLossBytes: selection.dataLossBytes,
                message,
                createdAt: promotedAt,
            })
            yield* this.repointStandbys(
                docker,
                input.database,
                set,
                promoted,
                observed.members
            ).pipe(Effect.ignore)
            return {
                databaseId: input.database.id,
                promoted: toHaMemberDto(promoted),
                previousPrimary:
                    previousPrimary === null
                        ? null
                        : toHaMemberDto(previousPrimary),
                fencing,
                leaseEpoch: epoch,
                timeline,
                dataLossBytes: selection.dataLossBytes,
                verifiedWrites: true,
                performedAt: promotedAt,
                auditEventId,
                message,
            } satisfies DatabaseHaFailoverResult
        })
    }

    private fencePrimary(
        docker: DockerEngineShape,
        member: HaMemberRecord
    ): Effect.Effect<FenceResult> {
        return Effect.gen({ self: this }, function* () {
            const scaled = yield* docker.swarmServices
                .scale(member.serviceName, 0)
                .pipe(
                    Effect.as(true),
                    Effect.catch(() => Effect.succeed(false))
                )
            if (scaled) {
                const tasks = yield* docker.swarmServices
                    .listTasks(member.serviceName)
                    .pipe(Effect.catch(() => Effect.succeed(null)))
                if (tasks !== null) {
                    const confirmed = assertHaFenceConfirmed(
                        tasks.map((task) => ({
                            state: task.Status.State,
                            desiredState: task.DesiredState,
                        }))
                    )
                    if (confirmed.ok) {
                        return { ok: true, mode: 'stopped' as const }
                    }
                }
            } else {
                const inspected = yield* docker.swarmServices
                    .inspect(member.serviceName)
                    .pipe(Effect.result)
                if (
                    Result.isFailure(inspected) &&
                    inspected.failure._tag === 'DockerNotFound'
                ) {
                    return { ok: true, mode: 'none' as const }
                }
                if (Result.isFailure(inspected)) {
                    return {
                        ok: false,
                        reason: `The old primary '${member.serviceName}' could not be inspected for fencing`,
                    }
                }
            }
            const containerId = yield* this.runningContainerId(
                docker,
                member.serviceName
            )
            if (containerId !== null) {
                const result = yield* docker.exec
                    .capture(
                        containerId,
                        haPsqlStatementsCommand(HA_READ_ONLY_STATEMENTS)
                    )
                    .pipe(Effect.catch(() => Effect.succeed(null)))
                if (
                    result !== null &&
                    result.exitCode === 0 &&
                    /(^|\n)\s*on\s*($|\n)/i.test(result.output)
                ) {
                    return { ok: true, mode: 'read-only' as const }
                }
            }
            return {
                ok: false,
                reason: `The old primary '${member.serviceName}' could not be fenced; refusing to promote while it might still write`,
            }
        })
    }

    private rollbackFencedPrimary(
        docker: DockerEngineShape,
        member: HaMemberRecord | null,
        fencing: 'stopped' | 'read-only' | 'none'
    ) {
        return Effect.gen({ self: this }, function* () {
            if (member === null || fencing === 'none') return
            if (fencing === 'read-only') {
                const containerId = yield* this.runningContainerId(
                    docker,
                    member.serviceName
                )
                if (containerId !== null) {
                    yield* docker.exec
                        .capture(
                            containerId,
                            haPsqlStatementsCommand(HA_READ_WRITE_STATEMENTS)
                        )
                        .pipe(Effect.ignore)
                }
            }
            yield* docker.swarmServices
                .scale(member.serviceName, 1)
                .pipe(Effect.ignore)
        })
    }

    private repointStandbys(
        docker: DockerEngineShape,
        database: HaDatabaseRecord,
        set: HaReplicaSetRecord,
        primary: HaMemberRecord,
        members: readonly HaMemberRecord[]
    ) {
        return Effect.gen({ self: this }, function* () {
            for (const member of members) {
                if (member.role !== 'standby') continue
                if (member.id === primary.id) continue
                if (member.id === set.primaryMemberId) continue
                if (member.status === 'fenced') continue
                yield* docker.swarmServices
                    .reconcile(
                        buildHaStandbySpec({
                            databaseId: database.id,
                            replicaSetId: set.id,
                            serviceName: member.serviceName,
                            image: database.image,
                            port: database.port,
                            volumeName: member.volumeName,
                            databaseName: database.databaseName,
                            username: database.username,
                            password: database.password,
                            nodeId: member.nodeId,
                            labels: {
                                'deployer.database_id': database.id,
                            },
                            primaryHost: primary.serviceName,
                            primaryPort: database.port,
                            applicationName: member.serviceName,
                        })
                    )
                    .pipe(
                        Effect.catchCause((cause) =>
                            Effect.logWarning(
                                `Standby ${member.serviceName} could not be re-pointed at the new primary: ${reasonOf(cause)}`
                            )
                        )
                    )
            }
        })
    }

    // ── Task helpers ─────────────────────────────────────────────────────────

    private runningContainerId(docker: DockerEngineShape, serviceName: string) {
        return docker.swarmServices.listTasks(serviceName).pipe(
            Effect.map(
                (tasks) =>
                    tasks.find(
                        (task) =>
                            task.Status.State === 'running' &&
                            task.Status.ContainerStatus?.ContainerID !==
                                undefined
                    )?.Status.ContainerStatus?.ContainerID ?? null
            ),
            Effect.catch(() => Effect.succeed(null))
        )
    }

    private primaryNodeId(
        docker: DockerEngineShape,
        database: HaDatabaseRecord
    ) {
        return this.serviceNodeId(
            docker,
            managedDatabaseTargetServiceName(database)
        )
    }

    private serviceNodeId(docker: DockerEngineShape, serviceName: string) {
        return docker.swarmServices.listTasks(serviceName).pipe(
            Effect.map(
                (tasks) =>
                    tasks.find(
                        (task) =>
                            task.Status.State === 'running' &&
                            typeof task.NodeID === 'string'
                    )?.NodeID ?? null
            ),
            Effect.catch(() => Effect.succeed(null))
        )
    }

    /** A distinct eligible node for a new standby, so members never co-locate. */
    private nextStandbyNodeId(
        docker: DockerEngineShape,
        usedNodes: ReadonlySet<string>,
        primaryNodeId: string | null
    ) {
        return docker.swarmNodes.list().pipe(
            Effect.map(
                (nodes) =>
                    nodes.find(
                        (node) =>
                            node.Status.State === 'ready' &&
                            node.Spec.Availability === 'active' &&
                            node.ID !== primaryNodeId &&
                            !usedNodes.has(node.ID)
                    )?.ID ?? null
            ),
            Effect.catch(() => Effect.succeed(null))
        )
    }

    private waitForRunning(docker: DockerEngineShape, serviceName: string) {
        return Effect.gen({ self: this }, function* () {
            const attempts = this.pollAttempts()
            for (let attempt = 0; attempt < attempts; attempt += 1) {
                const containerId = yield* this.runningContainerId(
                    docker,
                    serviceName
                )
                if (containerId !== null) return containerId
                if (attempt < attempts - 1) {
                    yield* Effect.sleep(this.pollInterval())
                }
            }
            return null
        })
    }

    private waitForPromotion(docker: DockerEngineShape, containerId: string) {
        return Effect.gen({ self: this }, function* () {
            const attempts = this.pollAttempts()
            for (let attempt = 0; attempt < attempts; attempt += 1) {
                const result = yield* docker.exec
                    .capture(containerId, haPsqlCommand(HA_IN_RECOVERY_SQL))
                    .pipe(Effect.catch(() => Effect.succeed(null)))
                if (result !== null && result.exitCode === 0) {
                    const inRecovery = parseHaInRecovery(result.output)
                    if (inRecovery === false) return false
                }
                if (attempt < attempts - 1) {
                    yield* Effect.sleep(this.pollInterval())
                }
            }
            return null
        })
    }

    private runOneShot(
        docker: DockerEngineShape,
        options: CreateContainerOptions
    ) {
        return Effect.gen(function* () {
            const created = yield* docker.containers.create(options)
            return yield* Effect.gen(function* () {
                yield* docker.containers.start(created.id)
                const exitCode = yield* docker.containers.wait(created.id)
                const output = yield* docker.logs
                    .read(created.id, { stdout: true, stderr: true })
                    .pipe(Effect.catch(() => Effect.succeed('')))
                return { exitCode, output } satisfies OneShotResult
            }).pipe(
                Effect.ensuring(
                    docker.containers.remove(created.id).pipe(Effect.ignore)
                )
            )
        })
    }

    private exclusive<A, E, R>(
        databaseId: string,
        operation: string,
        effect: Effect.Effect<A, E, R>
    ): Effect.Effect<A, E | RuntimeConflict, R> {
        if (this.active.has(databaseId)) {
            return Effect.fail(
                new RuntimeConflict({
                    reason: `An HA operation is already running for this database: ${operation}`,
                })
            )
        }
        this.active.add(databaseId)
        return effect.pipe(
            Effect.ensuring(
                Effect.sync(() => {
                    this.active.delete(databaseId)
                })
            )
        )
    }
}

function parseStandbyOrdinal(serviceName: string): number | null {
    const marker = '-standby-'
    const index = serviceName.toLowerCase().lastIndexOf(marker)
    if (index < 0) return null
    const value = Number.parseInt(serviceName.slice(index + marker.length), 10)
    return Number.isSafeInteger(value) && value > 0 ? value : null
}

export class HaService extends Context.Service<HaService, HaServiceShape>()(
    'runtime/HaService'
) {
    /** The implementation class; the module provides it with `useClass`. */
    static readonly live = HaServiceImpl
}
