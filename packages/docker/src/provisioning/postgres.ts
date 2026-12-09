import { Context, Effect, Layer } from 'effect'

import type { SwarmServiceSpecInput } from '@deployer/contracts-entities'

import { DockerEngine, type DockerEngineShape } from '../engine/docker-engine'
import { DockerUnavailable, type DockerError } from '../errors/errors'
import {
    platformNetworkName,
    platformOverlayNetworkName,
} from '../supervision/docker-supervisor-runtime'

/**
 * The platform's own Postgres, run as a swarm service.
 *
 * Its desired state is pure data (`buildPostgresSpec`); `PostgresProvisioner` is what makes the
 * engine match it and waits for the scheduler to start a task.
 *
 * ── HA IS A PLAN, NOT A FLAG ───────────────────────────────────────────────
 * `resolvePostgresHaPlan` decides whether the requested topology can exist at all. A replica needs its
 * own node (a stopped primary's replacement would otherwise fight a replica for the same disk), and PITR
 * needs an archive destination to restore from. A refusal is a typed `PostgresProvisionFailed` with the
 * reason; it is never a service that reports "HA" while running one task.
 */

export const MANAGED_POSTGRES_CONTAINER_NAME = 'deployer-postgres-dev'
export const MANAGED_POSTGRES_VOLUME_NAME = 'deployer_postgres_data'
export const MANAGED_POSTGRES_IMAGE = 'postgres:16-alpine'
export const MANAGED_POSTGRES_PORT = 5432
export const MANAGED_POSTGRES_ALIAS = 'global-db'

const MANAGED_POSTGRES_SERVICE_BASE_NAME = 'deployer-postgres'

/** The swarm service name, optionally scoped by a deployment prefix. */
export function managedPostgresServiceName(prefix?: string | null): string {
    return prefix === undefined || prefix === null || prefix === ''
        ? MANAGED_POSTGRES_SERVICE_BASE_NAME
        : `${MANAGED_POSTGRES_SERVICE_BASE_NAME}-${prefix}`
}

/** One streaming replica's service name: `<primary>-replica-N`, starting at 1. */
export function managedPostgresReplicaServiceName(
    prefix: string | null | undefined,
    replicaIndex: number
): string {
    return `${managedPostgresServiceName(prefix)}-replica-${String(replicaIndex)}`
}

/** One replica's own data volume; the primary's volume is never shared with a standby. */
export function managedPostgresReplicaVolumeName(
    prefix: string | null | undefined,
    replicaIndex: number
): string {
    const base = managedPostgresServiceName(prefix).replaceAll('-', '_')
    return `${base}_replica_${String(replicaIndex)}_data`
}

/** The identity the database is created with. */
export type PostgresIdentity = {
    readonly databaseName: string
    readonly username: string
    readonly password: string
    readonly image: string
}

/**
 * Continuous archiving (PITR).
 *
 * `archiveCommand` is the shell command Postgres runs for every completed WAL segment; without a real
 * destination (a shared volume, an object store, …) there is nothing to restore from. `restoreCommand`
 * is what a replica (or a restore) runs to fetch an archived segment.
 */
export type PostgresArchiveConfig = {
    readonly archiveCommand: string
    readonly restoreCommand?: string
}

/** What an operator asked for: replicas, optional PITR, and where the replicas may be placed. */
export type PostgresHaOptions = {
    readonly replicaCount: number
    readonly archive?: PostgresArchiveConfig
    /** Pin replicas to nodes labelled `deployer.region=<region>`. */
    readonly placementRegion?: string
}

/** The answer `resolvePostgresHaPlan` gives: either the topology to build or the reason it cannot exist. */
export type PostgresHaPlan =
    | {
          readonly ok: true
          readonly replicaCount: number
          readonly archive: PostgresArchiveConfig | null
      }
    | { readonly ok: false; readonly reason: string }

/**
 * Decide whether the requested topology can exist, before any service is touched.
 *
 * Pure, so the supervisor and the provisioner make the SAME decision and a spec can drive every refusal:
 *  - PITR was configured without an archive destination → refuse (nothing to restore from).
 *  - HA was requested but the swarm has no node beyond the primary's → refuse.
 *  - Otherwise return the replica count (0 when HA was not requested) and the archive to configure.
 */
export function resolvePostgresHaPlan(input: {
    readonly requested: boolean
    readonly replicaCount: number
    readonly availableNodes: number
    readonly archive?: PostgresArchiveConfig | null
}): PostgresHaPlan {
    const archive = input.archive ?? null
    if (archive !== null && archive.archiveCommand.trim().length === 0) {
        return {
            ok: false,
            reason: 'PITR requires an archive destination: set an archive command (a shared volume, an object store, …) before enabling continuous archiving.',
        }
    }

    if (!input.requested) return { ok: true, replicaCount: 0, archive }

    const replicas = Math.trunc(input.replicaCount)
    if (!Number.isFinite(replicas) || replicas < 1) {
        return {
            ok: false,
            reason: 'Postgres HA requires at least one replica.',
        }
    }
    const requiredNodes = replicas + 1
    if (input.availableNodes < requiredNodes) {
        return {
            ok: false,
            reason: `Postgres HA needs ${String(requiredNodes)} nodes (the primary plus ${String(replicas)} replica${replicas === 1 ? '' : 's'}), but the swarm reports ${String(input.availableNodes)}. A replica cannot share the primary's node and data directory.`,
        }
    }
    return { ok: true, replicaCount: replicas, archive }
}

/**
 * The desired PRIMARY swarm service, with no network attached yet (see `attachPostgresOverlay`).
 *
 * Without `ha` the spec is unchanged from the single-node database every install starts with. With `ha`
 * the primary is prepared for standbys (`wal_level=replica`, `hot_standby=on`, sender/slot headroom) and
 * for PITR (`archive_mode` + `archive_command`) — settings a running primary cannot gain from a replica.
 */
export function buildPostgresSpec(input: {
    prefix?: string | null
    identity: PostgresIdentity
    ha?: PostgresHaOptions
}): SwarmServiceSpecInput {
    const { databaseName, username, password, image } = input.identity
    return {
        name: managedPostgresServiceName(input.prefix),
        image,
        mode: 'replicated',
        replicas: 1,
        env: [
            `POSTGRES_DB=${databaseName}`,
            `POSTGRES_USER=${username}`,
            `POSTGRES_PASSWORD=${password}`,
        ],
        command: [],
        args: postgresPrimaryArgs(input.ha),
        labels: {
            'deployer.managed': 'true',
            'deployer.managed_reason': 'global_db',
        },
        containerLabels: {},
        mounts: [
            {
                type: 'volume',
                source: MANAGED_POSTGRES_VOLUME_NAME,
                target: '/var/lib/postgresql/data',
                readOnly: false,
            },
        ],
        placementPreferences: [],
        placementConstraints: [],
        resourcesLimits: {},
        resourcesReservations: {},
        // No host-published port: a publish bound 0.0.0.0:5432 put the platform's state store on every
        // interface. Consumers reach it on the platform overlay by its alias; the caller attaches it.
        networks: [],
        healthcheck: {
            test: ['CMD-SHELL', `pg_isready -U ${username} -d ${databaseName}`],
            intervalMs: 5_000,
            timeoutMs: 5_000,
            retries: 12,
            startPeriodMs: 5_000,
        },
        // The data directory is exclusive, so a replacement task can never run beside the old one:
        // start-first would leave the service at 0/1 forever.
        updateConfig: {
            parallelism: 1,
            delayMs: 0,
            order: 'stop-first',
            failureAction: 'rollback',
        },
        endpointMode: 'dnsrr',
        stopGracePeriodSeconds: 60,
        endpointPorts: [],
    }
}

/** The primary's extra `postgres -c` arguments: none without HA, so the single-node spec stays byte-compatible. */
function postgresPrimaryArgs(ha?: PostgresHaOptions): string[] {
    if (ha === undefined) return []
    // Two spare senders/slots so a rolling replica replacement does not run out during the overlap; ten is
    // Postgres's own default and enough headroom for a small fleet.
    const capacity = String(Math.max(10, Math.trunc(ha.replicaCount) + 2))
    const args = [
        '-c',
        'wal_level=replica',
        '-c',
        'hot_standby=on',
        '-c',
        `max_wal_senders=${capacity}`,
        '-c',
        `max_replication_slots=${capacity}`,
    ]
    if (
        ha.archive !== undefined &&
        ha.archive.archiveCommand.trim().length > 0
    ) {
        args.push(
            '-c',
            'archive_mode=on',
            '-c',
            `archive_command=${ha.archive.archiveCommand}`
        )
    }
    return args
}

/**
 * The desired STREAMING REPLICA swarm service (one service per replica, `-replica-N`).
 *
 * ── WHY A SHELL ENTRYPOINT ─────────────────────────────────────────────────
 * A standby is two steps: clone the primary once, then run Postgres on the clone. `-R` writes
 * `standby.signal` and `primary_conninfo`, so every later start streams automatically. The guard on
 * `PGDATA/PG_VERSION` makes a restart resume the existing data directory instead of re-cloning.
 *
 * ── WHY ITS OWN VOLUME AND NO `global-db` ALIAS ────────────────────────────
 * The data directory is the replica's; sharing the primary's would corrupt both. The service is
 * reachable under its own name only, so a client resolving `global-db` never lands on a read-only
 * standby and gets `cannot execute INSERT in a read-only transaction`.
 */
export function buildPostgresReplicaSpec(input: {
    prefix?: string | null
    identity: PostgresIdentity
    replicaIndex: number
    /** The primary's DSN, including credentials: what `pg_basebackup -d` connects with. */
    primaryDsn: string
    archive?: PostgresArchiveConfig | null
    placementRegion?: string
}): SwarmServiceSpecInput {
    const name = managedPostgresReplicaServiceName(
        input.prefix,
        input.replicaIndex
    )
    const { databaseName, username, image } = input.identity
    const restore =
        input.archive?.restoreCommand !== undefined &&
        input.archive.restoreCommand.trim().length > 0
            ? ` -c restore_command=${shellQuote(input.archive.restoreCommand)}`
            : ''
    const script = [
        'set -eu',
        'if [ ! -s "$PGDATA/PG_VERSION" ]; then',
        '  pg_basebackup -D "$PGDATA" -X stream -R -c fast -d "$POSTGRES_PRIMARY_CONNINFO"',
        'fi',
        `exec postgres -c hot_standby=on${restore}`,
    ].join('\n')

    return {
        name,
        image,
        mode: 'replicated',
        replicas: 1,
        env: [
            'PGDATA=/var/lib/postgresql/data',
            `POSTGRES_PRIMARY_CONNINFO=${input.primaryDsn}`,
        ],
        command: ['/bin/sh', '-c'],
        args: [script],
        labels: {
            'deployer.managed': 'true',
            'deployer.managed_reason': 'global_db_replica',
        },
        containerLabels: {},
        mounts: [
            {
                type: 'volume',
                source: managedPostgresReplicaVolumeName(
                    input.prefix,
                    input.replicaIndex
                ),
                target: '/var/lib/postgresql/data',
                readOnly: false,
            },
        ],
        placementPreferences: [],
        placementConstraints:
            input.placementRegion === undefined
                ? []
                : [`node.labels.deployer.region == ${input.placementRegion}`],
        resourcesLimits: {},
        resourcesReservations: {},
        networks: [
            {
                target: platformOverlayNetworkName(
                    platformNetworkName(input.prefix)
                ),
                aliases: [name],
            },
        ],
        healthcheck: {
            test: ['CMD-SHELL', `pg_isready -U ${username} -d ${databaseName}`],
            intervalMs: 5_000,
            timeoutMs: 5_000,
            retries: 12,
            startPeriodMs: 30_000,
        },
        // A replica can be replaced beside its old task: its data directory is its own, and the new task
        // re-clones if the clone never completed. Still stop-first, because the standby's slot is bounded.
        updateConfig: {
            parallelism: 1,
            delayMs: 0,
            order: 'stop-first',
            failureAction: 'rollback',
        },
        endpointMode: 'dnsrr',
        stopGracePeriodSeconds: 60,
        endpointPorts: [],
    }
}

/** Quote one shell word (the restore command runs inside `/bin/sh -c`). */
function shellQuote(value: string): string {
    return `'${value.replaceAll("'", `'\\''`)}'`
}

/** Attaches the platform overlay, with the aliases consumers resolve the database by. */
export function attachPostgresOverlay(
    spec: SwarmServiceSpecInput,
    prefix?: string | null
): SwarmServiceSpecInput {
    const base = platformNetworkName(prefix)
    spec.networks = [
        {
            target: platformOverlayNetworkName(base),
            aliases: [
                spec.name,
                MANAGED_POSTGRES_ALIAS,
                base === '' ? 'deployer-platform' : base,
            ],
        },
    ]
    return spec
}

/** The primary's DSN as a replica sees it: the service name on the platform overlay. */
export function postgresPrimaryDsn(
    identity: Pick<PostgresIdentity, 'databaseName' | 'username' | 'password'>,
    host: string
): string {
    const user = encodeURIComponent(identity.username)
    const password = encodeURIComponent(identity.password)
    const database = encodeURIComponent(identity.databaseName)
    return `postgres://${user}:${password}@${host}:${String(MANAGED_POSTGRES_PORT)}/${database}`
}

/** The scheduler rejected the service, or never started a task for it. */
export class PostgresProvisionFailed extends DockerUnavailable {}

/** The slice of the engine this provisioner needs; narrow enough that a spec can fake exactly it. */
export type PostgresProvisionerDeps = {
    readonly swarmServices: Pick<
        DockerEngineShape['swarmServices'],
        'reconcile' | 'listTasks' | 'remove' | 'list'
    >
    readonly networks: Pick<DockerEngineShape['networks'], 'ensureOverlay'>
    readonly swarmNodes: Pick<DockerEngineShape['swarmNodes'], 'list'>
}

export type PostgresProvisionerShape = {
    /** The overlay network the database lives on, created if needed. */
    readonly ensureOverlay: (
        prefix?: string | null
    ) => Effect.Effect<string, DockerError>
    /**
     * Brings the primary (and, when `ha` is requested and its plan is ok, the replicas) up to date and waits
     * until a task is running. Fails when the scheduler rejects it, no task runs within `waitAttempts`
     * checks (default 30, `waitIntervalMs` apart, default 2000), or the HA plan is refused.
     */
    readonly ensure: (input: {
        prefix?: string | null
        identity: PostgresIdentity
        ha?: PostgresHaOptions
        waitAttempts?: number
        waitIntervalMs?: number
    }) => Effect.Effect<SwarmServiceSpecInput, DockerError>
    /** Removes the primary and every replica service. */
    readonly remove: (
        prefix?: string | null
    ) => Effect.Effect<void, DockerError>
}

export class PostgresProvisioner extends Context.Service<
    PostgresProvisioner,
    PostgresProvisionerShape
>()('docker/PostgresProvisioner') {
    // The constructor type is explicit so declaration emit does not have to spell out the implementation's
    // private helpers; the class expression stays the one implementation.
    static readonly live: new (
        docker: PostgresProvisionerDeps
    ) => PostgresProvisionerShape =
        class PostgresProvisionerImpl implements PostgresProvisionerShape {
            constructor(private readonly docker: PostgresProvisionerDeps) {}

            ensureOverlay(
                prefix?: string | null
            ): ReturnType<PostgresProvisionerShape['ensureOverlay']> {
                return Effect.gen({ self: this }, function* () {
                    const overlay = platformOverlayNetworkName(
                        platformNetworkName(prefix)
                    )
                    yield* this.docker.networks.ensureOverlay({
                        name: overlay,
                        driver: 'overlay',
                        attachable: true,
                        ingress: false,
                        labels: {
                            'deployer.managed': 'true',
                            'deployer.platform': 'true',
                        },
                        enableIpv6: false,
                    })
                    return overlay
                })
            }

            /** Ready, active nodes: the only ones a task can be placed on. */
            private availableNodes(): Effect.Effect<number, DockerError> {
                return Effect.gen({ self: this }, function* () {
                    const nodes = yield* this.docker.swarmNodes.list()
                    return nodes.filter(
                        (node) =>
                            node.Spec.Availability === 'active' &&
                            node.Status.State === 'ready'
                    ).length
                })
            }

            private waitForRunningTask(
                name: string,
                attempts: number,
                intervalMs: number
            ): Effect.Effect<void, DockerError> {
                return Effect.gen({ self: this }, function* () {
                    for (let attempt = 1; attempt <= attempts; attempt++) {
                        const tasks = yield* this.docker.swarmServices
                            .listTasks(name)
                            .pipe(Effect.catch(() => Effect.succeed([])))
                        if (
                            tasks.some(
                                (task) => task.Status.State === 'running'
                            )
                        )
                            return
                        const rejected = tasks.find(
                            (task) => task.Status.State === 'rejected'
                        )
                        if (rejected !== undefined) {
                            return yield* Effect.fail(
                                new PostgresProvisionFailed({
                                    reason: `Global Postgres swarm service "${name}" was rejected by the scheduler: ${rejected.Status.Err ?? 'no reason reported'}`,
                                })
                            )
                        }
                        yield* Effect.sleep(intervalMs)
                    }
                    return yield* Effect.fail(
                        new PostgresProvisionFailed({
                            reason: `Global Postgres swarm service "${name}" has no running task after ${String(attempts)} attempts`,
                        })
                    )
                })
            }

            /**
             * Drop replica services above the planned count, so scaling down actually removes them.
             *
             * A failed list is not a convergence failure: the replicas that ARE planned were reconciled, and the next
             * pass retries the cleanup.
             */
            private removeExtraReplicas(
                prefix: string | null | undefined,
                replicaCount: number
            ): Effect.Effect<void, DockerError> {
                return Effect.gen({ self: this }, function* () {
                    const servicePrefix = `${managedPostgresServiceName(prefix)}-replica-`
                    const services = yield* this.docker.swarmServices
                        .list()
                        .pipe(Effect.catch(() => Effect.succeed([])))
                    for (const service of services) {
                        const name = service.Spec.Name
                        if (!name.startsWith(servicePrefix)) continue
                        const index = Number(name.slice(servicePrefix.length))
                        if (Number.isInteger(index) && index > replicaCount)
                            yield* this.docker.swarmServices.remove(name)
                    }
                })
            }

            ensure(
                input: Parameters<PostgresProvisionerShape['ensure']>[0]
            ): ReturnType<PostgresProvisionerShape['ensure']> {
                return Effect.gen({ self: this }, function* () {
                    const plan =
                        input.ha === undefined
                            ? undefined
                            : resolvePostgresHaPlan({
                                  requested: true,
                                  replicaCount: input.ha.replicaCount,
                                  availableNodes: yield* this.availableNodes(),
                                  archive: input.ha.archive,
                              })
                    if (plan !== undefined && !plan.ok) {
                        return yield* Effect.fail(
                            new PostgresProvisionFailed({ reason: plan.reason })
                        )
                    }

                    const spec = attachPostgresOverlay(
                        buildPostgresSpec({
                            prefix: input.prefix,
                            identity: input.identity,
                            ha: input.ha,
                        }),
                        input.prefix
                    )
                    yield* this.ensureOverlay(input.prefix)
                    yield* this.docker.swarmServices.reconcile(spec, 1)
                    yield* this.waitForRunningTask(
                        spec.name,
                        input.waitAttempts ?? 30,
                        input.waitIntervalMs ?? 2_000
                    )

                    if (plan?.ok === true && plan.replicaCount > 0) {
                        const primaryDsn = postgresPrimaryDsn(
                            input.identity,
                            spec.name
                        )
                        for (
                            let index = 1;
                            index <= plan.replicaCount;
                            index++
                        ) {
                            const replica = buildPostgresReplicaSpec({
                                prefix: input.prefix,
                                identity: input.identity,
                                replicaIndex: index,
                                primaryDsn,
                                archive: plan.archive,
                                placementRegion: input.ha?.placementRegion,
                            })
                            yield* this.docker.swarmServices.reconcile(
                                replica,
                                1
                            )
                            yield* this.waitForRunningTask(
                                replica.name,
                                input.waitAttempts ?? 30,
                                input.waitIntervalMs ?? 2_000
                            )
                        }
                        yield* this.removeExtraReplicas(
                            input.prefix,
                            plan.replicaCount
                        )
                    }
                    return spec
                })
            }

            remove(
                prefix?: string | null
            ): ReturnType<PostgresProvisionerShape['remove']> {
                return Effect.gen({ self: this }, function* () {
                    yield* this.removeExtraReplicas(prefix, 0)
                    yield* this.docker.swarmServices.remove(
                        managedPostgresServiceName(prefix)
                    )
                })
            }
        }

    static readonly Live: Layer.Layer<
        PostgresProvisioner,
        never,
        DockerEngine
    > = Layer.effect(
        PostgresProvisioner,
        Effect.gen(function* () {
            return new PostgresProvisioner.live(yield* DockerEngine)
        })
    )
}

/**
 * Compatibility alias for the one consumer that still builds the provisioner directly
 * (`setup-install.service.ts`), kept until that call site moves to `new PostgresProvisioner.live(engine)`.
 * It constructs the class; it does not hide an implementation.
 */
export function makePostgresProvisioner(
    docker: PostgresProvisionerDeps
): PostgresProvisionerShape {
    return new PostgresProvisioner.live(docker)
}
