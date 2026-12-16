import type { SwarmServiceSpecInput } from '@deployer/contracts-entities'
import type {
    DatabaseHaEvent,
    DatabaseHaMember,
    DatabaseHaMemberRole,
    DatabaseHaMemberStatus,
    DatabaseHaStatusResponse,
} from '@deployer/runtime-contracts'

import {
    DATABASE_DATA_PATHS,
    MANAGED_DATABASE_OVERLAY,
    databaseEnvironment,
    databaseHealthcheck,
} from '../managed-database/managed-database.rules'
import {
    PITR_WAL_ARCHIVE_PATH,
    assertPitrArchiveVolume,
    parseLsn,
    pitrPostgresArgs,
    safePitrError,
} from '../pitr/pitr.rules'

/**
 * Streaming-replication rules for a platform-managed Postgres database
 * (docs/architecture/44-postgres-pitr-ha.md, phase 4).
 *
 * Everything here is a PURE decision: the two service specs, the clone argv,
 * the observation queries, LSN/lag arithmetic, the lease/fencing rules and the
 * promotion choice. The service and its specs share these exact values, so the
 * bytes that reach Postgres and the decision that promotes a node are testable
 * without Docker or a Swarm cluster.
 *
 * ── THE SAFETY PROPERTY ────────────────────────────────────────────────────
 * A standby is promoted only after (a) it acquired the lease at the epoch it
 * presents and (b) the old primary is FENCED — its tasks are gone or it is
 * read-only. "The first one to answer" is never a promotion rule.
 */

/** Only Postgres has streaming replication in this platform. */
export const HA_REPLICATION_USER = 'deployer_replicator'

/** The database's existing encrypted password is projected into these env vars. */
export const HA_REPLICATION_PASSWORD_ENV = 'PGPASSWORD'

/** The HBA config that admits replication connections over the overlay. */
export const HA_PG_HBA_CONFIG_NAME = 'deployer-ha-pg-hba'
/**
 * A file OUTSIDE PGDATA but in a directory the postgres image already owns.
 * A config mounted under `/etc/postgresql` would need a directory the image
 * may not create; the data directory's parent always exists.
 */
export const HA_PG_HBA_CONFIG_PATH = '/var/lib/postgresql/pg_hba.conf'

export const HA_PG_HBA_CONTENT = [
    'local all all trust',
    'host all all 127.0.0.1/32 scram-sha-256',
    'host all all ::1/128 scram-sha-256',
    'host all all 0.0.0.0/0 scram-sha-256',
    `host replication ${HA_REPLICATION_USER} 0.0.0.0/0 scram-sha-256`,
    `host replication ${HA_REPLICATION_USER} ::/0 scram-sha-256`,
].join('\n')

/** Enough for one primary plus every standby in a replica set. */
export const HA_MAX_WAL_SENDERS = 10
export const HA_WAL_KEEP_SIZE = '512MB'

/** A standby lagging past either threshold is `lagging`, not `streaming`. */
export const HA_MAX_HEALTHY_LAG_BYTES = 64 * 1024 * 1024
export const HA_MAX_HEALTHY_LAG_SECONDS = 30

/** How long a primary may be unreachable before automatic failover considers it lost. */
export const HA_FAILOVER_GRACE_MS = 30_000

/** How fresh a standby observation must be to be promoted. */
export const HA_CANDIDATE_MAX_STALENESS_MS = 60_000

/** The lease TTL; the reconciler renews it on every pass. */
export const HA_LEASE_TTL_MS = 30_000

/** The exact SQL that creates/updates the replication role without printing the password. */
export const HA_REPLICATION_ROLE_SCRIPT = [
    "\\set repluser 'deployer_replicator'",
    '\\set replpass `printf \'%s\' "$POSTGRES_PASSWORD"`',
    "SELECT format('CREATE ROLE %I WITH REPLICATION LOGIN PASSWORD %L', :'repluser', :'replpass')",
    "WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :'repluser') \\gexec",
    "SELECT format('ALTER ROLE %I WITH REPLICATION LOGIN PASSWORD %L', :'repluser', :'replpass') \\gexec",
].join('\n')

/** One row for the primary's insert position and one per connected standby. */
export const HA_PRIMARY_OBSERVATION_SQL = [
    "SELECT 'STATE|' || pg_is_in_recovery()::text",
    'UNION ALL',
    "SELECT 'LSN|' || pg_current_wal_lsn()::text",
    'UNION ALL',
    "SELECT 'REPL|' || coalesce(application_name, '') || '|' || coalesce(state, '') || '|' || coalesce(sent_lsn::text, '') || '|' || coalesce(replay_lsn::text, '')",
    'FROM pg_stat_replication',
].join(' ')

/** The standby's recovery state, replayed LSN and last replay timestamp. */
export const HA_STANDBY_OBSERVATION_SQL =
    "SELECT 'STATE|' || pg_is_in_recovery()::text || '|' || coalesce(pg_last_wal_replay_lsn()::text, '') || '|' || coalesce(to_char(pg_last_xact_replay_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"'), '')"

export const HA_PROMOTE_SQL = 'SELECT pg_promote(true, 60)'

/**
 * A write probe inside a transaction that rolls back. It proves the new primary
 * accepts writes without leaving a marker table behind.
 */
export const HA_WRITE_PROBE_SQL =
    'BEGIN; CREATE TEMP TABLE deployer_ha_probe (id integer); INSERT INTO deployer_ha_probe VALUES (1); ROLLBACK;'

export const HA_IN_RECOVERY_SQL =
    "SELECT CASE WHEN pg_is_in_recovery() THEN 't' ELSE 'f' END"

/** The timeline recorded by the last checkpoint; read after a promotion/checkpoint. */
export const HA_TIMELINE_SQL =
    'CHECKPOINT; SELECT timeline_id::text FROM pg_control_checkpoint()'

export const HA_READ_ONLY_STATEMENTS = [
    'ALTER SYSTEM SET default_transaction_read_only = on',
    'SELECT pg_reload_conf()',
    'SHOW default_transaction_read_only',
] as const

export const HA_READ_WRITE_STATEMENTS = [
    'ALTER SYSTEM SET default_transaction_read_only = off',
    'SELECT pg_reload_conf()',
] as const

export const HA_READ_ONLY_SQL = HA_READ_ONLY_STATEMENTS.join('; ')
export const HA_READ_WRITE_SQL = HA_READ_WRITE_STATEMENTS.join('; ')

/**
 * Run one SQL statement inside a member container. The SQL is a single argv
 * value; the password comes from the container's own `POSTGRES_PASSWORD`.
 */
export function haPsqlCommand(sql: string): string[] {
    return [
        'sh',
        '-c',
        'PGPASSWORD="$POSTGRES_PASSWORD" exec psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -tA -F "|" -v ON_ERROR_STOP=1 -c "$1"',
        'deployer-ha-psql',
        sql,
    ]
}

/**
 * Run several statements as separate `-c` arguments. `ALTER SYSTEM` must not
 * share one implicit transaction with the `pg_reload_conf()` that follows it.
 */
export function haPsqlStatementsCommand(
    statements: readonly string[]
): string[] {
    return [
        'sh',
        '-c',
        'exec env PGPASSWORD="$POSTGRES_PASSWORD" psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -tA -F "|" -v ON_ERROR_STOP=1 "$@"',
        'deployer-ha-psql',
        ...statements.flatMap((statement) => ['-c', statement]),
    ]
}

/** Run the idempotent replication-role script from stdin. */
export function haReplicationRoleCommand(): string[] {
    return [
        'sh',
        '-c',
        'PGPASSWORD="$POSTGRES_PASSWORD" exec psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1 -f -',
    ]
}

const DOCKER_SERVICE_PATTERN = /^[a-z0-9][a-z0-9-]{0,62}$/
const DOCKER_VOLUME_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,254}$/

// ─── Names ───────────────────────────────────────────────────────────────────

function compactId(id: string): string {
    const compact = id.replace(/-/g, '').slice(0, 16)
    if (compact.length < 8) {
        throw new Error(`'${id}' is not a valid database id`)
    }
    return compact
}

function withSuffix(base: string, suffix: string): string {
    const clean = base
        .toLowerCase()
        .replace(/[^a-z0-9-]/g, '-')
        .replace(/^-+/, '')
    const room = Math.max(1, 63 - suffix.length)
    const name = `${clean.slice(0, room)}${suffix}`.replace(/-+$/, '')
    if (!DOCKER_SERVICE_PATTERN.test(name)) {
        throw new Error(`'${name}' is not a valid Swarm service name`)
    }
    return name
}

/** A standby service name derived from the database's stable service name. */
export function haStandbyServiceName(
    databaseServiceName: string,
    index: number
): string {
    if (!Number.isInteger(index) || index < 1) {
        throw new Error(`'${String(index)}' is not a valid standby index`)
    }
    return withSuffix(databaseServiceName, `-standby-${String(index)}`)
}

/** Each member owns its own volume; the primary keeps the database's volume. */
export function haStandbyVolumeName(databaseId: string, index: number): string {
    if (!Number.isInteger(index) || index < 1) {
        throw new Error(`'${String(index)}' is not a valid standby index`)
    }
    return `deployer-db-ha-${compactId(databaseId)}-s${String(index)}`
}

export function assertHaDataVolume(volumeName: string): void {
    if (!DOCKER_VOLUME_PATTERN.test(volumeName)) {
        throw new Error(`'${volumeName}' is not a valid Docker volume name`)
    }
}

export function assertHaDistinctVolumes(volumes: readonly string[]): void {
    for (const volume of volumes) assertHaDataVolume(volume)
    if (new Set(volumes).size !== volumes.length) {
        throw new Error(
            'Every replica member must have its own data volume; no member may share one'
        )
    }
}

// ─── Engine / topology ───────────────────────────────────────────────────────

export function assertHaEngine(engine: string): void {
    if (engine !== 'postgres') {
        throw new Error(
            `Streaming replication is only available for Postgres databases, not '${engine}'`
        )
    }
}

export type HaNode = {
    readonly id: string
    readonly ready: boolean
    readonly availability: string
}

export type HaTopologyPlan =
    | {
          readonly ok: true
          readonly topology: 'replica-set'
          readonly standbyCount: number
          readonly nodeIds: string[]
      }
    | {
          readonly ok: false
          readonly code:
              | 'invalid_engine'
              | 'invalid_topology'
              | 'single_node'
              | 'not_enough_nodes'
          readonly reason: string
      }

/**
 * Decide whether a deployment can host a replica set and which nodes the
 * members are pinned to. A single eligible node is `single-node`; it is never
 * silently treated as a replica set.
 */
export function planHaTopology(input: {
    readonly engine: string
    readonly standbyCount: number
    readonly nodes: readonly HaNode[]
    /** The node the existing primary runs on, when it can be read. */
    readonly preferredNodeId?: string | null
}): HaTopologyPlan {
    if (input.engine !== 'postgres') {
        return {
            ok: false,
            code: 'invalid_engine',
            reason: `engine_unsupported: streaming replication is only available for Postgres databases, not '${input.engine}'`,
        }
    }
    if (
        !Number.isInteger(input.standbyCount) ||
        input.standbyCount < 1 ||
        input.standbyCount > 3
    ) {
        return {
            ok: false,
            code: 'invalid_topology',
            reason: 'A replica set needs between 1 and 3 standbys',
        }
    }
    const eligible = input.nodes.filter(
        (node) =>
            node.ready && node.availability === 'active' && node.id.length > 0
    )
    const memberCount = input.standbyCount + 1
    if (eligible.length === 0) {
        return {
            ok: false,
            code: 'single_node',
            reason: 'No Swarm node is ready, so high availability cannot be placed',
        }
    }
    if (eligible.length < memberCount) {
        return {
            ok: false,
            code: eligible.length === 1 ? 'single_node' : 'not_enough_nodes',
            reason:
                eligible.length === 1
                    ? 'This deployment has one Swarm node; high availability needs at least two'
                    : `This deployment has ${String(eligible.length)} eligible nodes for ${String(memberCount)} replica members`,
        }
    }
    const preferred = eligible.find((node) => node.id === input.preferredNodeId)
    const ordered =
        preferred === undefined ? eligible : [preferred, ...eligible]
    const nodeIds: string[] = []
    for (const node of ordered) {
        if (nodeIds.length >= memberCount) break
        if (!nodeIds.includes(node.id)) nodeIds.push(node.id)
    }
    if (nodeIds.length < memberCount) {
        return {
            ok: false,
            code: 'not_enough_nodes',
            reason: `Only ${String(nodeIds.length)} distinct nodes could be assigned to ${String(memberCount)} replica members`,
        }
    }
    return {
        ok: true,
        topology: 'replica-set',
        standbyCount: input.standbyCount,
        nodeIds,
    }
}

// ─── Spec builders ───────────────────────────────────────────────────────────

export type HaSpecInput = {
    readonly databaseId: string
    readonly replicaSetId: string
    readonly serviceName: string
    readonly image: string
    readonly port: number
    readonly volumeName: string
    readonly databaseName: string
    readonly username: string
    readonly password: string
    readonly publicPort?: number | null
    readonly nodeId?: string | null
    /** The HA HBA config every member mounts; also used after promotion. */
    readonly hbaConfigName?: string
    /** Extra DNS aliases; the stable endpoint is added to the writable primary. */
    readonly aliases?: readonly string[]
    readonly labels?: Record<string, string>
    readonly pitr?: { readonly archiveVolume: string }
}

function haArgs(pitr: boolean): string[] {
    const args = [
        '-c',
        'wal_level=replica',
        '-c',
        `max_wal_senders=${String(HA_MAX_WAL_SENDERS)}`,
        '-c',
        `wal_keep_size=${HA_WAL_KEEP_SIZE}`,
        '-c',
        'hot_standby=on',
        '-c',
        `hba_file=${HA_PG_HBA_CONFIG_PATH}`,
    ]
    if (pitr) {
        for (const arg of pitrPostgresArgs()) {
            if (!args.includes(arg)) args.push(arg)
        }
    }
    return args
}

function haPlacement(nodeId: string | null | undefined) {
    return {
        placementPreferences: [{ spreadDescriptor: 'node.id' }],
        placementConstraints:
            nodeId === null || nodeId === undefined
                ? []
                : [`node.id==${nodeId}`],
        placementMaxReplicasPerNode: 1,
    }
}

function haNetwork(input: HaSpecInput) {
    const aliases = [input.serviceName, ...(input.aliases ?? [])].filter(
        (alias, index, all) => all.indexOf(alias) === index
    )
    return [
        {
            target: MANAGED_DATABASE_OVERLAY,
            aliases,
        },
    ]
}

function haLabels(input: HaSpecInput, role: 'primary' | 'standby') {
    return {
        'deployer.managed': 'true',
        'deployer.managed_kind': 'database',
        'deployer.database_engine': 'postgres',
        'deployer.ha_role': role,
        'deployer.ha_replica_set_id': input.replicaSetId,
        ...(input.pitr === undefined
            ? {}
            : {
                  'deployer.pitr_enabled': 'true',
                  'deployer.pitr_archive_volume': input.pitr.archiveVolume,
              }),
        ...(input.labels ?? {}),
    }
}

/**
 * The writable member. It keeps the database's existing data volume; enabling
 * HA never copies the live primary into a new volume. If PITR is enabled its
 * archive arguments and separate archive volume are preserved.
 */
export function buildHaPrimarySpec(input: HaSpecInput): SwarmServiceSpecInput {
    assertHaDataVolume(input.volumeName)
    if (input.pitr !== undefined) {
        assertPitrArchiveVolume(input.volumeName, input.pitr.archiveVolume)
    }
    const mounts: SwarmServiceSpecInput['mounts'] = [
        {
            type: 'volume',
            source: input.volumeName,
            target: DATABASE_DATA_PATHS.postgres,
            readOnly: false,
        },
    ]
    if (input.pitr !== undefined) {
        mounts.push({
            type: 'volume',
            source: input.pitr.archiveVolume,
            target: PITR_WAL_ARCHIVE_PATH,
            readOnly: false,
        })
    }
    return {
        name: input.serviceName,
        image: input.image,
        mode: 'replicated',
        replicas: 1,
        env: [
            ...databaseEnvironment('postgres', input),
            // The replication role reuses the database's password. It is an env
            // value, never a label; no second credential is persisted.
            `REPLICATION_USER=${HA_REPLICATION_USER}`,
        ],
        command: [],
        args: haArgs(input.pitr !== undefined),
        labels: haLabels(input, 'primary'),
        containerLabels: {},
        mounts,
        configs: [
            {
                source: input.hbaConfigName ?? HA_PG_HBA_CONFIG_NAME,
                target: HA_PG_HBA_CONFIG_PATH,
            },
        ],
        ...haPlacement(input.nodeId),
        resourcesLimits: {},
        resourcesReservations: {},
        networks: haNetwork(input),
        healthcheck: databaseHealthcheck('postgres', input),
        updateConfig: {
            parallelism: 1,
            delayMs: 0,
            order: 'stop-first',
            // A failed HA update must not roll back to a non-replication spec
            // while a standby is already streaming from it.
            failureAction: 'pause',
        },
        endpointMode: 'dnsrr',
        stopGracePeriodSeconds: 60,
        endpointPorts:
            input.publicPort === undefined || input.publicPort === null
                ? []
                : [
                      {
                          targetPort: input.port,
                          publishedPort: input.publicPort,
                          protocol: 'tcp',
                          publishMode: 'ingress',
                      },
                  ],
    }
}

export type HaStandbySpecInput = HaSpecInput & {
    readonly primaryHost: string
    readonly primaryPort: number
    /** `application_name` the primary reports in `pg_stat_replication`. */
    readonly applicationName: string
}

/**
 * A read-only member. It mounts ONLY its own data volume and starts in recovery
 * against the primary. `PGPASSWORD` is the database's existing password; the
 * connection string contains no password, so `pg_basebackup -R` cannot write
 * one into `postgresql.auto.conf`.
 */
export function buildHaStandbySpec(
    input: HaStandbySpecInput
): SwarmServiceSpecInput {
    assertHaDataVolume(input.volumeName)
    const conninfo = haPrimaryConninfo({
        host: input.primaryHost,
        port: input.primaryPort,
        user: HA_REPLICATION_USER,
        applicationName: input.applicationName,
    })
    return {
        name: input.serviceName,
        image: input.image,
        mode: 'replicated',
        replicas: 1,
        env: [
            ...databaseEnvironment('postgres', input),
            `PGPASSWORD=${input.password}`,
            `PRIMARY_CONNINFO=${conninfo}`,
        ],
        command: [],
        args: [
            '-c',
            'hot_standby=on',
            '-c',
            `primary_conninfo=${conninfo}`,
            '-c',
            'wal_level=replica',
            '-c',
            `max_wal_senders=${String(HA_MAX_WAL_SENDERS)}`,
            '-c',
            `wal_keep_size=${HA_WAL_KEEP_SIZE}`,
            '-c',
            `hba_file=${HA_PG_HBA_CONFIG_PATH}`,
        ],
        labels: haLabels(input, 'standby'),
        containerLabels: {},
        mounts: [
            {
                type: 'volume',
                source: input.volumeName,
                target: DATABASE_DATA_PATHS.postgres,
                readOnly: false,
            },
        ],
        configs: [
            {
                source: input.hbaConfigName ?? HA_PG_HBA_CONFIG_NAME,
                target: HA_PG_HBA_CONFIG_PATH,
            },
        ],
        ...haPlacement(input.nodeId),
        resourcesLimits: {},
        resourcesReservations: {},
        networks: haNetwork(input),
        healthcheck: databaseHealthcheck('postgres', input),
        updateConfig: {
            parallelism: 1,
            delayMs: 0,
            order: 'stop-first',
            failureAction: 'pause',
        },
        endpointMode: 'dnsrr',
        stopGracePeriodSeconds: 60,
        endpointPorts: [],
    }
}

/** `key='value'` escaping for a libpq connection string. */
function conninfoValue(value: string): string {
    return `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`
}

/**
 * The non-secret half of the standby's replication connection. The password is
 * NOT here: libpq reads it from `PGPASSWORD`, the database's existing encrypted
 * password projected into the task environment.
 */
export function haPrimaryConninfo(input: {
    readonly host: string
    readonly port: number
    readonly user: string
    readonly applicationName: string
}): string {
    const host = conninfoValue(input.host)
    const user = conninfoValue(input.user)
    const app = conninfoValue(input.applicationName)
    return `host=${host} port=${String(input.port)} user=${user} application_name=${app}`
}

/**
 * The one-shot clone body. It clears the standby's OWN volume, then runs
 * `pg_basebackup -R`; `-R` writes `standby.signal` and a password-free
 * `primary_conninfo`. The connection string is pinned by the caller and never
 * contains `PGPASSWORD`.
 */
export const HA_CLONE_SCRIPT = [
    'set -e',
    'if [ -z "$1" ]; then echo "missing primary conninfo" >&2; exit 2; fi',
    'mkdir -p "$PGDATA"',
    'find "$PGDATA" -mindepth 1 -maxdepth 1 -exec rm -rf {} +',
    'exec pg_basebackup -R -X stream -c fast -D "$PGDATA" -d "$1"',
].join('\n')

export function haCloneCommand(conninfo: string): string[] {
    return ['sh', '-c', HA_CLONE_SCRIPT, 'ha-standby-clone', conninfo]
}

// ─── Observation / parsing ───────────────────────────────────────────────────

export type HaPrimaryReplicationRow = {
    readonly applicationName: string
    readonly state: string
    readonly sentLsn: string | null
    readonly replayLsn: string | null
}

export type HaPrimaryObservation = {
    readonly inRecovery: boolean | null
    readonly currentLsn: string | null
    readonly replicas: HaPrimaryReplicationRow[]
}

function nonEmpty(value: string | undefined): string | null {
    return value === undefined || value.trim() === '' ? null : value.trim()
}

/** Parse the marked `psql -tA -F '|'` output of `HA_PRIMARY_OBSERVATION_SQL`. */
export function parseHaPrimaryObservation(
    output: string
): HaPrimaryObservation | null {
    let currentLsn: string | null = null
    let inRecovery: boolean | null = null
    let sawRow = false
    const replicas: HaPrimaryReplicationRow[] = []
    for (const line of output.split('\n')) {
        const trimmed = line.trim()
        if (trimmed === '') continue
        if (trimmed.startsWith('STATE|')) {
            sawRow = true
            inRecovery = parseBoolean(trimmed.slice(6))
            continue
        }
        if (trimmed.startsWith('LSN|')) {
            sawRow = true
            currentLsn = nonEmpty(trimmed.slice(4))
            continue
        }
        if (trimmed.startsWith('REPL|')) {
            sawRow = true
            const parts = trimmed.split('|')
            replicas.push({
                applicationName: parts[1] ?? '',
                state: parts[2] ?? '',
                sentLsn: nonEmpty(parts[3]),
                replayLsn: nonEmpty(parts[4]),
            })
        }
    }
    if (!sawRow) return null
    return { inRecovery, currentLsn, replicas }
}

export type HaStandbyObservation = {
    readonly inRecovery: boolean
    readonly replayLsn: string | null
    readonly replayAt: Date | null
}

function parseBoolean(value: string | undefined): boolean | null {
    if (value === undefined) return null
    const normalized = value.trim().toLowerCase()
    if (normalized === 't' || normalized === 'true') return true
    if (normalized === 'f' || normalized === 'false') return false
    return null
}

/** Parse the marked output of `HA_STANDBY_OBSERVATION_SQL`. */
export function parseHaStandbyObservation(
    output: string
): HaStandbyObservation | null {
    for (const line of output.split('\n')) {
        const trimmed = line.trim()
        if (!trimmed.startsWith('STATE|')) continue
        const parts = trimmed.split('|')
        const inRecovery = parseBoolean(parts[1])
        if (inRecovery === null) return null
        const replayAtRaw = nonEmpty(parts[3])
        const replayAt = replayAtRaw === null ? null : new Date(replayAtRaw)
        return {
            inRecovery,
            replayLsn: nonEmpty(parts[2]),
            replayAt:
                replayAt !== null && !Number.isNaN(replayAt.getTime())
                    ? replayAt
                    : null,
        }
    }
    return null
}

/** Parse a single `t`/`f` cell (the promotion verification). */
export function parseHaInRecovery(output: string): boolean | null {
    return parseBoolean(output.trim().split(/\s+/)[0])
}

/** Parse the timeline id printed by `pg_control_checkpoint()`. */
export function parseHaTimeline(output: string): number | null {
    const line = output
        .split('\n')
        .map((value) => value.trim())
        .filter((value) => value !== '')
        .at(-1)
    if (line === undefined || !/^\d+$/.test(line)) return null
    const timeline = Number(line)
    return Number.isSafeInteger(timeline) && timeline >= 0 ? timeline : null
}

// ─── Lag math ────────────────────────────────────────────────────────────────

export function lsnLagBytes(
    primaryLsn: string | null,
    replayLsn: string | null
): number | null {
    if (primaryLsn === null || replayLsn === null) return null
    const primary = parseLsn(primaryLsn)
    const replay = parseLsn(replayLsn)
    if (primary === null || replay === null) return null
    const diff = primary > replay ? primary - replay : 0n
    if (diff > BigInt(Number.MAX_SAFE_INTEGER)) {
        return Number.MAX_SAFE_INTEGER
    }
    return Number(diff)
}

export function replayLagSeconds(
    replayAt: Date | null,
    now: Date
): number | null {
    if (replayAt === null) return null
    const seconds = Math.floor((now.getTime() - replayAt.getTime()) / 1000)
    return Number.isFinite(seconds) ? Math.max(0, seconds) : null
}

export type HaMemberHealth = {
    readonly status: DatabaseHaMemberStatus
    readonly healthy: boolean
}

/**
 * Classify one observation. A standby that reports `pg_is_in_recovery = false`
 * is NOT healthy: it claims to be a writable primary while the plan still calls
 * it a standby, which is the split-brain shape this tier must surface.
 */
export function classifyHaMember(input: {
    readonly role: DatabaseHaMemberRole
    readonly storedStatus: DatabaseHaMemberStatus
    readonly running: boolean
    readonly inRecovery: boolean | null
    readonly lagBytes: number
    readonly lagSeconds: number
}): HaMemberHealth {
    if (input.storedStatus === 'fenced') {
        return { status: 'fenced', healthy: false }
    }
    if (input.storedStatus === 'stopped' && !input.running) {
        return { status: 'stopped', healthy: false }
    }
    if (!input.running) {
        return {
            status:
                input.storedStatus === 'provisioning' ||
                input.storedStatus === 'cloning'
                    ? input.storedStatus
                    : 'failed',
            healthy: false,
        }
    }
    if (input.inRecovery === null) {
        return { status: 'degraded', healthy: false }
    }
    if (input.role === 'primary') {
        return input.inRecovery
            ? { status: 'degraded', healthy: false }
            : { status: 'streaming', healthy: true }
    }
    if (!input.inRecovery) {
        return { status: 'degraded', healthy: false }
    }
    const healthy =
        input.lagBytes <= HA_MAX_HEALTHY_LAG_BYTES &&
        input.lagSeconds <= HA_MAX_HEALTHY_LAG_SECONDS
    return { status: healthy ? 'streaming' : 'lagging', healthy }
}

// ─── Lease / fencing ─────────────────────────────────────────────────────────

export type HaLeaseState = {
    readonly ownerMemberId: string | null
    readonly epoch: number
    readonly expiresAt: Date | null
}

export type HaLeaseDecision =
    | {
          readonly ok: true
          readonly kind: 'acquire' | 'renew'
          readonly ownerMemberId: string
          readonly epoch: number
          readonly expiresAt: Date
      }
    | {
          readonly ok: false
          readonly code: 'lease_held'
          readonly holderMemberId: string
          readonly epoch: number
          readonly reason: string
      }

function leaseHeld(lease: HaLeaseState, now: Date): boolean {
    return (
        lease.ownerMemberId !== null &&
        lease.expiresAt !== null &&
        lease.expiresAt.getTime() > now.getTime()
    )
}

/**
 * The quorum/lease gate. A candidate may renew its own unexpired lease, acquire
 * a free or EXPIRED lease with a higher epoch, and is refused while another
 * member holds an unexpired lease. This is the split-brain refusal.
 */
export function decideHaLease(input: {
    readonly lease: HaLeaseState
    readonly candidateMemberId: string
    readonly now: Date
    readonly ttlMs: number
}): HaLeaseDecision {
    const ttl = Math.max(1, input.ttlMs)
    if (leaseHeld(input.lease, input.now)) {
        if (input.lease.ownerMemberId === input.candidateMemberId) {
            return {
                ok: true,
                kind: 'renew',
                ownerMemberId: input.candidateMemberId,
                epoch: input.lease.epoch,
                expiresAt: new Date(input.now.getTime() + ttl),
            }
        }
        return {
            ok: false,
            code: 'lease_held',
            holderMemberId: input.lease.ownerMemberId ?? 'unknown',
            epoch: input.lease.epoch,
            reason: `The writable-primary lease is held by member '${input.lease.ownerMemberId ?? 'unknown'}' until ${input.lease.expiresAt?.toISOString() ?? 'unknown'}`,
        }
    }
    return {
        ok: true,
        kind: 'acquire',
        ownerMemberId: input.candidateMemberId,
        // A free, expired, or transferred lease always advances the fencing
        // token. Only a live renewal keeps the epoch.
        epoch: input.lease.epoch + 1,
        expiresAt: new Date(input.now.getTime() + ttl),
    }
}

export type HaLeaseRefusal =
    | { readonly ok: true }
    | {
          readonly ok: false
          readonly code: 'lease_not_held'
          readonly reason: string
      }

/**
 * A promotion must present EXACTLY the lease it acquired. A stale epoch means
 * another supervisor fenced the candidate and owns the writable role now.
 */
export function assertHaLeaseOwned(input: {
    readonly lease: HaLeaseState
    readonly memberId: string
    readonly epoch: number
    readonly now: Date
}): HaLeaseRefusal {
    if (
        input.lease.ownerMemberId !== input.memberId ||
        input.lease.epoch !== input.epoch ||
        !leaseHeld(input.lease, input.now)
    ) {
        return {
            ok: false,
            code: 'lease_not_held',
            reason: `Member '${input.memberId}' does not hold lease epoch ${String(input.epoch)}; promotion is refused`,
        }
    }
    return { ok: true }
}

export type HaTaskState = {
    readonly state: string
    readonly desiredState?: string
}

const NOT_LIVE_TASK_STATES = new Set([
    'complete',
    'completed',
    'failed',
    'rejected',
    'remove',
    'removed',
])

/**
 * True when a task may still have a Postgres process. A task that is
 * `running`/`starting`/`shutdown` is live: `shutdown` means the engine has
 * SIGNALed it, not that the process has exited, and promoting before the process
 * exits is a split-brain window.
 */
export function hasLiveHaTasks(tasks: readonly HaTaskState[]): boolean {
    return tasks.some((task) => {
        const state = task.state.trim().toLowerCase()
        if (NOT_LIVE_TASK_STATES.has(state)) return false
        if (state === 'pending' && task.desiredState === 'shutdown') {
            return false
        }
        return true
    })
}

export function assertHaFenceConfirmed(
    tasks: readonly HaTaskState[]
): { readonly ok: true } | { readonly ok: false; readonly reason: string } {
    if (hasLiveHaTasks(tasks)) {
        return {
            ok: false,
            reason: 'The old primary still has a live task; promoting now could allow two writable primaries',
        }
    }
    return { ok: true }
}

// ─── Promotion selection ─────────────────────────────────────────────────────

export type HaPromotionMember = {
    readonly id: string
    readonly role: DatabaseHaMemberRole
    readonly status: DatabaseHaMemberStatus
    readonly serviceName: string
    readonly replayLsn: string | null
}

export type HaPromotionObservation = {
    readonly memberId: string
    readonly running: boolean
    readonly inRecovery: boolean
    readonly replayLsn: string | null
    readonly lastSeenAt: Date | null
    readonly lagSeconds: number
}

export type HaPromotionDecision =
    | {
          readonly ok: true
          readonly memberId: string
          readonly serviceName: string
          readonly replayLsn: string
          readonly dataLossBytes: number
      }
    | {
          readonly ok: false
          readonly code: 'candidate_unavailable' | 'no_candidate'
          readonly reason: string
      }

const NON_CANDIDATE_MEMBER_STATUSES = new Set<DatabaseHaMemberStatus>([
    'fenced',
    'stopped',
    'provisioning',
    'cloning',
    'promoting',
    'failed',
])

/**
 * The most advanced healthy standby: highest replayed LSN, then the smallest
 * lag, then the stable service name. A stale observation or a standby that
 * claims to be out of recovery is excluded.
 */
export function selectHaPromotionCandidate(input: {
    readonly standbys: readonly HaPromotionMember[]
    readonly observations: readonly HaPromotionObservation[]
    readonly requestedMemberId?: string
    readonly primaryLastLsn: string | null
    readonly now: Date
}): HaPromotionDecision {
    const observationById = new Map(
        input.observations.map((observation) => [
            observation.memberId,
            observation,
        ])
    )
    const eligible = input.standbys.filter((member) => {
        if (NON_CANDIDATE_MEMBER_STATUSES.has(member.status)) return false
        if (member.role !== 'standby') return false
        const observation = observationById.get(member.id)
        if (observation === undefined) return false
        if (!observation.running || !observation.inRecovery) return false
        if (
            observation.lastSeenAt === null ||
            input.now.getTime() - observation.lastSeenAt.getTime() >
                HA_CANDIDATE_MAX_STALENESS_MS
        ) {
            return false
        }
        return parseLsn(observation.replayLsn ?? '') !== null
    })
    if (input.requestedMemberId !== undefined) {
        const requested = eligible.find(
            (member) => member.id === input.requestedMemberId
        )
        if (requested === undefined) {
            return {
                ok: false,
                code: 'candidate_unavailable',
                reason: `Member '${input.requestedMemberId}' is not a healthy streaming standby and cannot be promoted`,
            }
        }
    }
    const ranked = [...eligible].sort((left, right) => {
        const leftObservation = observationById.get(left.id)
        const rightObservation = observationById.get(right.id)
        const leftLsn = parseLsn(leftObservation?.replayLsn ?? '') ?? 0n
        const rightLsn = parseLsn(rightObservation?.replayLsn ?? '') ?? 0n
        if (leftLsn !== rightLsn) return leftLsn > rightLsn ? -1 : 1
        const leftLag = leftObservation?.lagSeconds ?? 0
        const rightLag = rightObservation?.lagSeconds ?? 0
        if (leftLag !== rightLag) return leftLag - rightLag
        return left.serviceName.localeCompare(right.serviceName)
    })
    const chosen = ranked[0]
    if (chosen === undefined) {
        return {
            ok: false,
            code: 'no_candidate',
            reason: 'No healthy streaming standby is available to promote',
        }
    }
    const observation = observationById.get(chosen.id)
    const replayLsn = observation?.replayLsn ?? chosen.replayLsn
    if (replayLsn === null) {
        return {
            ok: false,
            code: 'no_candidate',
            reason: 'The chosen standby has no replayed LSN',
        }
    }
    return {
        ok: true,
        memberId: chosen.id,
        serviceName: chosen.serviceName,
        replayLsn,
        dataLossBytes: lsnLagBytes(input.primaryLastLsn, replayLsn) ?? 0,
    }
}

export function assertHaFailoverConfirmed(confirm: boolean):
    | { readonly ok: true }
    | {
          readonly ok: false
          readonly code: 'confirmation_required'
          readonly reason: string
      } {
    if (!confirm) {
        return {
            ok: false,
            code: 'confirmation_required',
            reason: 'A failover stops the old primary and promotes a standby; pass confirm: true to proceed',
        }
    }
    return { ok: true }
}

/** A promotion is verified only when the candidate is writable AND accepts a write. */
export function assertHaPromotionVerified(input: {
    readonly inRecovery: boolean | null
    readonly writeExitCode: number
}):
    | { readonly ok: true }
    | {
          readonly ok: false
          readonly reason: string
      } {
    if (input.inRecovery === null) {
        return {
            ok: false,
            reason: 'The promoted standby did not report its recovery state',
        }
    }
    if (input.inRecovery) {
        return {
            ok: false,
            reason: 'The promoted standby is still in recovery and cannot accept writes',
        }
    }
    if (input.writeExitCode !== 0) {
        return {
            ok: false,
            reason: 'The promoted standby refused a write probe',
        }
    }
    return { ok: true }
}

// ─── Status ──────────────────────────────────────────────────────────────────

export type HaReplicaSetSnapshot = {
    readonly id: string
    readonly databaseId: string
    readonly status: DatabaseHaStatusResponse['status']
    readonly topology: DatabaseHaStatusResponse['topology']
    readonly endpoint: string
    readonly standbyCount: number
    readonly autoFailover: boolean
    readonly leaseOwnerMemberId: string | null
    readonly leaseEpoch: number
    readonly leaseExpiresAt: Date | null
    readonly primaryMemberId: string | null
    readonly lastFailoverAt: Date | null
    readonly lastError: string | null
}

export function toHaLease(
    set: HaReplicaSetSnapshot,
    now: Date
): DatabaseHaStatusResponse['lease'] {
    return {
        holderMemberId: set.leaseOwnerMemberId,
        epoch: set.leaseEpoch,
        expiresAt: set.leaseExpiresAt,
        held:
            set.leaseOwnerMemberId !== null &&
            set.leaseExpiresAt !== null &&
            set.leaseExpiresAt.getTime() > now.getTime(),
    }
}

/**
 * Derive the public status from the plan and the members. It NEVER upgrades a
 * single-node deployment to `active`: a set with one eligible node is
 * `single-node`, and a replica set whose lease or a standby is unhealthy is
 * `degraded`.
 */
export function buildHaStatus(input: {
    readonly databaseId: string
    readonly engine: DatabaseHaStatusResponse['engine']
    readonly endpoint: string
    readonly set: HaReplicaSetSnapshot | null
    readonly members: readonly DatabaseHaMember[]
    readonly lastEvent: DatabaseHaEvent | null
    readonly now: Date
}): DatabaseHaStatusResponse {
    if (input.engine !== 'postgres') {
        return {
            databaseId: input.databaseId,
            engine: input.engine,
            enabled: false,
            topology: 'single-node',
            status: 'single-node',
            endpoint: input.endpoint,
            standbyCount: 0,
            autoFailover: false,
            primary: null,
            standbys: [],
            lease: {
                holderMemberId: null,
                epoch: 0,
                expiresAt: null,
                held: false,
            },
            maxLagBytes: 0,
            maxLagSeconds: 0,
            lastFailoverAt: null,
            lastError: null,
            message: `engine_unsupported: streaming replication is only available for Postgres; this '${input.engine}' database is single-node`,
            lastEvent: null,
        }
    }
    if (input.set === null) {
        return {
            databaseId: input.databaseId,
            engine: input.engine,
            enabled: false,
            topology: 'single-node',
            status: 'disabled',
            endpoint: input.endpoint,
            standbyCount: 0,
            autoFailover: false,
            primary: null,
            standbys: [],
            lease: {
                holderMemberId: null,
                epoch: 0,
                expiresAt: null,
                held: false,
            },
            maxLagBytes: 0,
            maxLagSeconds: 0,
            lastFailoverAt: null,
            lastError: null,
            message: 'High availability is not enabled for this database',
            lastEvent: input.lastEvent,
        }
    }
    const lease = toHaLease(input.set, input.now)
    const primary =
        input.members.find(
            (member) => member.id === input.set?.primaryMemberId
        ) ??
        input.members.find((member) => member.role === 'primary') ??
        null
    const standbys = input.members.filter((member) => member.role === 'standby')
    const relevantStandbys = standbys.filter(
        (member) => member.status !== 'fenced'
    )
    const maxLagBytes = relevantStandbys.reduce(
        (max, member) => Math.max(max, member.lagBytes),
        0
    )
    const maxLagSeconds = relevantStandbys.reduce(
        (max, member) => Math.max(max, member.lagSeconds),
        0
    )
    if (input.set.topology === 'single-node') {
        return {
            databaseId: input.databaseId,
            engine: input.engine,
            enabled: false,
            topology: 'single-node',
            status: 'single-node',
            endpoint: input.set.endpoint,
            standbyCount: 0,
            autoFailover: false,
            primary,
            standbys,
            lease,
            maxLagBytes,
            maxLagSeconds,
            lastFailoverAt: input.set.lastFailoverAt,
            lastError: input.set.lastError,
            message:
                'This deployment can run only one database member; it reports single-node rather than claiming HA',
            lastEvent: input.lastEvent,
        }
    }
    if (input.set.status === 'enabling') {
        return {
            databaseId: input.databaseId,
            engine: input.engine,
            enabled: true,
            topology: input.set.topology,
            status: 'enabling',
            endpoint: input.set.endpoint,
            standbyCount: input.set.standbyCount,
            autoFailover: input.set.autoFailover,
            primary,
            standbys,
            lease,
            maxLagBytes,
            maxLagSeconds,
            lastFailoverAt: input.set.lastFailoverAt,
            lastError: input.set.lastError,
            message: 'The replica set is being provisioned',
            lastEvent: input.lastEvent,
        }
    }
    if (input.set.status === 'failed') {
        return {
            databaseId: input.databaseId,
            engine: input.engine,
            enabled: true,
            topology: input.set.topology,
            status: 'failed',
            endpoint: input.set.endpoint,
            standbyCount: input.set.standbyCount,
            autoFailover: input.set.autoFailover,
            primary,
            standbys,
            lease,
            maxLagBytes,
            maxLagSeconds,
            lastFailoverAt: input.set.lastFailoverAt,
            lastError: input.set.lastError,
            message:
                input.set.lastError ??
                'The replica set did not converge; see the last error',
            lastEvent: input.lastEvent,
        }
    }
    if (input.set.status === 'disabled') {
        return {
            databaseId: input.databaseId,
            engine: input.engine,
            enabled: false,
            topology: input.set.topology,
            status: 'disabled',
            endpoint: input.set.endpoint,
            standbyCount: input.set.standbyCount,
            autoFailover: false,
            primary,
            standbys,
            lease,
            maxLagBytes,
            maxLagSeconds,
            lastFailoverAt: input.set.lastFailoverAt,
            lastError: input.set.lastError,
            message: 'High availability is disabled; the primary keeps running',
            lastEvent: input.lastEvent,
        }
    }
    const degradedReasons: string[] = []
    if (primary === null) {
        degradedReasons.push('there is no primary member')
    } else if (!primary.healthy) {
        degradedReasons.push(`primary '${primary.serviceName}' is not healthy`)
    }
    if (!lease.held) {
        degradedReasons.push('the primary lease is not held')
    }
    if (relevantStandbys.length === 0) {
        degradedReasons.push('there is no standby member left to fail over to')
    }
    for (const standby of relevantStandbys) {
        if (!standby.healthy) {
            degradedReasons.push(
                `standby '${standby.serviceName}' is ${standby.status}`
            )
        }
    }
    const status = degradedReasons.length === 0 ? 'active' : 'degraded'
    return {
        databaseId: input.databaseId,
        engine: input.engine,
        enabled: true,
        topology: input.set.topology,
        status,
        endpoint: input.set.endpoint,
        standbyCount: input.set.standbyCount,
        autoFailover: input.set.autoFailover,
        primary,
        standbys,
        lease,
        maxLagBytes,
        maxLagSeconds,
        lastFailoverAt: input.set.lastFailoverAt,
        lastError: input.set.lastError,
        message:
            status === 'active'
                ? `One primary and ${String(relevantStandbys.length)} streaming standby${relevantStandbys.length === 1 ? '' : 's'}`
                : `The replica set is degraded: ${degradedReasons.join('; ')}`,
        lastEvent: input.lastEvent,
    }
}

/** Redact a failure sentence; the database password never reaches a row or a client. */
export function safeHaError(output: string, password: string): string {
    return safePitrError(output, password)
}
