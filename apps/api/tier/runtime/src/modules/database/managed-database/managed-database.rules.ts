import type {
    ManagedDatabase,
    ManagedDatabaseEngine,
    SwarmServiceSpecInput,
} from '@deployer/contracts-entities'

import { databaseResourceShape } from '../database-lifecycle/database-lifecycle.rules'
import {
    PITR_WAL_ARCHIVE_PATH,
    assertPitrArchiveVolume,
    assertPitrEngine,
    pitrPostgresArgs,
} from '../pitr/pitr.rules'

/** Where each engine keeps its data inside the container. */
export const DATABASE_DATA_PATHS = Object.freeze({
    postgres: '/var/lib/postgresql/data',
    mysql: '/var/lib/mysql',
    mariadb: '/var/lib/mysql',
    mongodb: '/data/db',
    redis: '/data',
} satisfies Record<ManagedDatabaseEngine, string>)

/** The env var each engine reads for the generated password (also used by the dump commands). */
export const DATABASE_PASSWORD_ENV = Object.freeze({
    postgres: 'POSTGRES_PASSWORD',
    mysql: 'MYSQL_PASSWORD',
    mariadb: 'MARIADB_PASSWORD',
    mongodb: 'MONGO_INITDB_ROOT_PASSWORD',
    redis: 'REDIS_PASSWORD',
} satisfies Record<ManagedDatabaseEngine, string>)

export const MANAGED_DATABASE_OVERLAY = 'deployer-managed-databases'

export function managedDatabaseVolumeName(serviceId: string): string {
    return `deployer-db-${serviceId.replace(/-/g, '').slice(0, 16)}`
}

export function managedDatabaseServiceName(
    projectId: string,
    name: string
): string {
    return `db-${projectId.slice(0, 8)}-${name}`
        .toLowerCase()
        .replace(/[^a-z0-9-]/g, '-')
        .slice(0, 63)
}

/**
 * The metadata key an HA failover writes when the writable primary lives on a
 * member service whose Swarm name is not the database's original name.
 *
 * A service name is immutable in Swarm, so a promoted standby keeps its own
 * service name and carries the database's stable DNS alias. Every path that
 * needs the writable member (start/stop/restart, PITR base backups, a running
 * task) must follow this pointer instead of recomputing the pre-HA name.
 */
export const HA_PRIMARY_SERVICE_METADATA_KEY = 'deployer.ha.primary_service'

/** The Swarm service that currently holds the writable data, HA-aware. */
export function managedDatabaseTargetServiceName(
    row: Pick<ManagedDatabase, 'projectId' | 'name' | 'metadata'>
): string {
    const override = row.metadata?.[HA_PRIMARY_SERVICE_METADATA_KEY]
    return typeof override === 'string' && override.length > 0
        ? override
        : managedDatabaseServiceName(row.projectId, row.name)
}

/**
 * The engine's own environment. Values come from the caller, which generated
 * and SEALED them; this function only names them the way each image expects.
 */
export function databaseEnvironment(
    engine: ManagedDatabaseEngine,
    input: {
        readonly databaseName: string
        readonly username: string
        readonly password: string
    }
): string[] {
    switch (engine) {
        case 'postgres':
            return [
                `POSTGRES_DB=${input.databaseName}`,
                `POSTGRES_USER=${input.username}`,
                `POSTGRES_PASSWORD=${input.password}`,
            ]
        case 'mysql':
            return [
                `MYSQL_DATABASE=${input.databaseName}`,
                `MYSQL_USER=${input.username}`,
                `MYSQL_PASSWORD=${input.password}`,
                // ponytail: the root account shares the generated password. Split it
                // when an operator asks for separate root credentials (FEAT-007).
                `MYSQL_ROOT_PASSWORD=${input.password}`,
            ]
        case 'mariadb':
            return [
                `MARIADB_DATABASE=${input.databaseName}`,
                `MARIADB_USER=${input.username}`,
                `MARIADB_PASSWORD=${input.password}`,
                `MARIADB_ROOT_PASSWORD=${input.password}`,
            ]
        case 'mongodb':
            return [
                `MONGO_INITDB_DATABASE=${input.databaseName}`,
                `MONGO_INITDB_ROOT_USERNAME=${input.username}`,
                `MONGO_INITDB_ROOT_PASSWORD=${input.password}`,
            ]
        case 'redis':
            return [`REDIS_PASSWORD=${input.password}`]
    }
}

function databaseArgs(
    engine: ManagedDatabaseEngine,
    password: string
): string[] {
    // Redis has no image-level password variable; `requirepass` is the only way.
    return engine === 'redis'
        ? ['redis-server', '--requirepass', password, '--appendonly', 'yes']
        : []
}

export function databaseHealthcheck(
    engine: ManagedDatabaseEngine,
    input: { readonly databaseName: string; readonly username: string }
): {
    test: string[]
    intervalMs: number
    timeoutMs: number
    retries: number
    startPeriodMs: number
} {
    const test =
        engine === 'postgres'
            ? [
                  'CMD-SHELL',
                  `pg_isready -U ${input.username} -d ${input.databaseName}`,
              ]
            : engine === 'mysql'
              ? ['CMD-SHELL', 'mysqladmin ping -h 127.0.0.1 --silent']
              : engine === 'mariadb'
                ? ['CMD-SHELL', 'healthcheck.sh --connect --innodb_initialized']
                : engine === 'mongodb'
                  ? [
                        'CMD-SHELL',
                        'mongosh --quiet --eval \'db.adminCommand("ping")\'',
                    ]
                  : ['CMD-SHELL', 'redis-cli ping']
    return {
        test,
        intervalMs: 10_000,
        timeoutMs: 5_000,
        retries: 12,
        startPeriodMs: 10_000,
    }
}

/**
 * A managed database as a swarm service: one replica, a named data volume, a
 * healthcheck, and NO host publish unless the caller asked for one (which the
 * platform expires). Pure data; the provisioner is what makes the engine match.
 *
 * `pitr` turns on WAL archiving for Postgres. The archive volume is ALWAYS a
 * different volume from the data volume: a caller cannot pass the data volume
 * name and silently put the timeline inside the directory it recovers.
 *
 * `resources` sets BOTH the task's limits and its reservations from one
 * millicore/MiB pair (C08 resize). Limits alone would let the scheduler pack a
 * node until the database is throttled before it starts; the reservation is
 * what makes "this database has 2 CPUs" true at placement time.
 */
export function buildManagedDatabaseSpec(input: {
    readonly engine: ManagedDatabaseEngine
    readonly serviceName: string
    readonly image: string
    readonly port: number
    readonly volumeName: string
    readonly databaseName: string
    readonly username: string
    readonly password: string
    readonly publicPort?: number | null
    readonly labels?: Record<string, string>
    readonly resources?: {
        readonly cpuMillicores: number
        readonly memoryMb: number
    }
    readonly pitr?: {
        readonly archiveVolume: string
    }
}): SwarmServiceSpecInput {
    const args = databaseArgs(input.engine, input.password)
    const resources =
        input.resources === undefined
            ? null
            : databaseResourceShape(input.resources)
    const mounts: SwarmServiceSpecInput['mounts'] = [
        {
            type: 'volume',
            source: input.volumeName,
            target: DATABASE_DATA_PATHS[input.engine],
            readOnly: false,
        },
    ]
    if (input.pitr !== undefined) {
        // The builder refuses a non-Postgres engine and a layout whose
        // archive is the data volume. Enabling PITR goes through the same
        // function, so there is one definition of a supported layout.
        assertPitrEngine(input.engine)
        assertPitrArchiveVolume(input.volumeName, input.pitr.archiveVolume)
        args.push(...pitrPostgresArgs())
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
        env: databaseEnvironment(input.engine, input),
        command: [],
        args,
        labels: {
            'deployer.managed': 'true',
            'deployer.managed_kind': 'database',
            'deployer.database_engine': input.engine,
            ...(input.pitr === undefined
                ? {}
                : {
                      'deployer.pitr_enabled': 'true',
                      'deployer.pitr_archive_volume': input.pitr.archiveVolume,
                  }),
            ...(input.labels ?? {}),
        },
        containerLabels: {},
        mounts,
        placementPreferences: [],
        placementConstraints: [],
        resourcesLimits: resources?.limits ?? {},
        resourcesReservations: resources?.reservations ?? {},
        networks: [
            {
                target: MANAGED_DATABASE_OVERLAY,
                aliases: [input.serviceName],
            },
        ],
        healthcheck: databaseHealthcheck(input.engine, input),
        // The data directory is exclusive: a replacement task must never run
        // beside the old one, or a fresh volume initialises over a live one.
        updateConfig: {
            parallelism: 1,
            delayMs: 0,
            order: 'stop-first',
            failureAction: 'rollback',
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

/** The URI a caller pastes into an application. */
export function databaseConnectionString(input: {
    readonly engine: ManagedDatabaseEngine
    readonly host: string
    readonly port: number
    readonly databaseName: string
    readonly username: string
    readonly password: string
}): string {
    return databaseConnectionUrl(input, encodeURIComponent(input.password))
}

/**
 * The same URI with a literal `<password>` placeholder and no secret. The
 * connection helper is a READ, so it must not decrypt the sealed password; this
 * template and the real string share one builder, so they cannot drift.
 */
export function databaseConnectionTemplate(input: {
    readonly engine: ManagedDatabaseEngine
    readonly host: string
    readonly port: number
    readonly databaseName: string
    readonly username: string
}): string {
    return databaseConnectionUrl(input, '<password>')
}

function databaseConnectionUrl(
    input: {
        readonly engine: ManagedDatabaseEngine
        readonly host: string
        readonly port: number
        readonly databaseName: string
        readonly username: string
    },
    password: string
): string {
    const user = encodeURIComponent(input.username)
    const host = `${input.host}:${String(input.port)}`
    switch (input.engine) {
        case 'postgres':
            return `postgresql://${user}:${password}@${host}/${input.databaseName}`
        case 'mysql':
        case 'mariadb':
            return `mysql://${user}:${password}@${host}/${input.databaseName}`
        case 'mongodb':
            return `mongodb://${user}:${password}@${host}/${input.databaseName}?authSource=admin`
        case 'redis':
            return `redis://:${password}@${host}`
    }
}

/**
 * The command that writes a dump to stdout, base64-encoded so the exec channel
 * (which transports text) cannot corrupt binary output. Runs INSIDE the
 * database container, so the credentials are the ones already in its env.
 *
 * The dump goes to a FILE, never straight into a pipe: `cmd | base64` reports
 * base64's status, so a pg_dump that died halfway looked like a successful
 * (truncated) backup. `set -e` plus writing the dump first makes the exec exit
 * non-zero, and keeps pg_dump's warnings off the base64 stream.
 */
export function databaseDumpCommand(engine: ManagedDatabaseEngine): string[] {
    const shell = (script: string) => ['sh', '-c', script]
    const file = '/tmp/deployer-backup.dump'
    const errors = '/tmp/deployer-backup.err'
    const write = (dump: string) =>
        shell(
            `set -e; trap 'rm -f "${file}" "${errors}"' EXIT; { ${dump} ; } 2>"${errors}" || { cat "${errors}" >&2; exit 1; }; base64 "${file}"`
        )
    switch (engine) {
        case 'postgres':
            return write(
                `PGPASSWORD="$POSTGRES_PASSWORD" pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc > "${file}"`
            )
        case 'mysql':
            return write(
                `MYSQL_PWD="$MYSQL_PASSWORD" mysqldump --single-transaction -u "$MYSQL_USER" "$MYSQL_DATABASE" > "${file}"`
            )
        case 'mariadb':
            return write(
                `MYSQL_PWD="$MARIADB_PASSWORD" mariadb-dump --single-transaction -u "$MARIADB_USER" "$MARIADB_DATABASE" > "${file}"`
            )
        case 'mongodb':
            return write(
                `mongodump --username "$MONGO_INITDB_ROOT_USERNAME" --password "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin --archive > "${file}"`
            )
        case 'redis':
            // redis-cli writes the RDB itself; its progress goes to the log.
            return write(
                `redis-cli --no-auth-warning -a "$REDIS_PASSWORD" --rdb "${file}" >/dev/null`
            )
    }
}
