import z from 'zod/v4'

import type { CreateContainerOptions } from '@deployer/docker'
import {
    backupDrillResultSchema,
    backupRemoteStateSchema,
    notConfiguredRemote,
    type BackupRemoteState,
} from '@deployer/runtime-contracts'

import {
    backupEncryptionSidecarSchema,
    unencryptedBackupEncryptionSidecar,
} from '../../../core/backup/backup-encryption/backup-encryption.rules'

import type Docker from 'dockerode'

/**
 * Platform self-backup: a `pg_dump` of the global Postgres.
 *
 * Everything here is a pure decision — connection parsing, container argv,
 * metadata parsing, retention — so the service and its specs share the exact
 * bytes that reach the engine. The database password reaches the container ONLY
 * as an environment variable (`PGPASSWORD`), never in an argv, a container name,
 * a label or a stored sidecar.
 */

export const PLATFORM_DB_BACKUP_VOLUME = 'deployer-db-backups'
export const PLATFORM_DB_BACKUP_IMAGE = 'postgres:16-alpine'
export const PLATFORM_DB_BACKUP_MOUNT_PATH = '/backups'
export const PLATFORM_DB_BACKUP_FORMAT = 'custom' as const
export const DEFAULT_PLATFORM_DB_BACKUP_KEEP = 7
export const DEFAULT_PLATFORM_DB_BACKUP_NETWORK = 'deployer-platform'

/** A scratch volume is mounted at `/backups` for one dump/restore and then removed. */
export const PLATFORM_DB_BACKUP_SCRATCH_VOLUME_PREFIX =
    'deployer-db-backup-scratch-'
/** The database a drill restores into; it is dropped after the drill. */
export const PLATFORM_DB_DRILL_DATABASE_PREFIX = 'deployer_restore_drill_'

/** Base64 downloads travel through the JSON procedures; keep one reply bounded. */
export const MAX_PLATFORM_DB_BACKUP_DOWNLOAD_BYTES = 64 * 1024 * 1024

const BACKUP_ID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const SHA256_PATTERN = /^[0-9a-f]{64}$/
const DRILL_TOKEN_PATTERN = /^[a-z0-9]{8,24}$/
const DRILL_DATABASE_PATTERN = /^deployer_restore_drill_[a-z0-9]{8,24}$/

export function isSafePlatformDbBackupId(id: string): boolean {
    return BACKUP_ID_PATTERN.test(id)
}

export function assertSafePlatformDbBackupId(id: string): void {
    if (!isSafePlatformDbBackupId(id)) {
        throw new Error(`'${id}' is not a valid platform database backup id`)
    }
}

export function platformDbBackupArchivePath(id: string): string {
    assertSafePlatformDbBackupId(id)
    return `${PLATFORM_DB_BACKUP_MOUNT_PATH}/${id}.dump`
}

export function platformDbBackupMetadataPath(id: string): string {
    assertSafePlatformDbBackupId(id)
    return `${PLATFORM_DB_BACKUP_MOUNT_PATH}/${id}.json`
}

/** A generated, operation-scoped scratch volume; never the platform backup volume. */
export function platformDbBackupScratchVolume(token: string): string {
    if (!DRILL_TOKEN_PATTERN.test(token)) {
        throw new Error(`'${token}' is not a valid scratch-volume token`)
    }
    return `${PLATFORM_DB_BACKUP_SCRATCH_VOLUME_PREFIX}${token}`
}

/** A generated scratch database name; only this grammar may reach `createdb`/`dropdb`. */
export function platformDbRestoreDrillDatabase(token: string): string {
    if (!DRILL_TOKEN_PATTERN.test(token)) {
        throw new Error(`'${token}' is not a valid restore-drill token`)
    }
    return `${PLATFORM_DB_DRILL_DATABASE_PREFIX}${token}`
}

export function isSafeDrillDatabase(name: string): boolean {
    return DRILL_DATABASE_PATTERN.test(name)
}

export function assertSafeDrillDatabase(name: string): void {
    if (!isSafeDrillDatabase(name)) {
        throw new Error(`'${name}' is not a valid restore-drill database name`)
    }
}

// ─── Connection ─────────────────────────────────────────────────────────────

export type PlatformDbConnection = {
    readonly host: string
    readonly port: number
    readonly user: string
    readonly database: string
    /** Never logged, never stored, never part of argv. */
    readonly password: string
    /** The Docker network the one-shot container joins. */
    readonly network: string
    /** When false, the password is sent only when it is non-empty. */
    readonly hasPassword: boolean
}

export type PlatformDbConnectionSource = {
    readonly managedEnabled: boolean
    readonly managedUrl: string | undefined
    readonly managedHost: string
    readonly managedPort: number
    readonly managedUser: string
    readonly managedPassword: string | undefined
    readonly managedDatabase: string
    readonly nodeDatabaseUrl: string | null
    readonly network: string
}

/**
 * Resolve the database the runtime itself connects to.
 *
 * Precedence is the same as `GlobalDatabaseModule`: the compose/operator
 * managed block wins, then the node's persisted `database_url`. If neither
 * exists there is no safe target; this refuses instead of guessing `localhost`
 * and dumping some other Postgres.
 */
export function resolvePlatformDbConnection(
    source: PlatformDbConnectionSource
): PlatformDbConnection {
    const network = assertNetworkName(source.network)
    if (source.managedEnabled) {
        const explicit =
            source.managedUrl === undefined ? '' : source.managedUrl.trim()
        if (explicit !== '') {
            return assertConnection({
                ...parsePostgresUrl(explicit),
                network,
            })
        }
        if (
            source.managedPassword === undefined ||
            source.managedPassword === ''
        ) {
            throw new Error(
                'The managed platform database has no password configured (MANAGED_GLOBAL_DB_PASSWORD), so a backup cannot authenticate; refusing to run a dump against an unknown database'
            )
        }
        return assertConnection({
            host: source.managedHost,
            port: source.managedPort,
            user: source.managedUser,
            database: source.managedDatabase,
            password: source.managedPassword,
            network,
            hasPassword: true,
        })
    }

    const nodeUrl =
        source.nodeDatabaseUrl === null ? '' : source.nodeDatabaseUrl.trim()
    if (nodeUrl !== '') {
        return assertConnection({ ...parsePostgresUrl(nodeUrl), network })
    }

    throw new Error(
        'The platform database connection is not configured (no MANAGED_GLOBAL_DB_* block and no node database URL); refusing to back up a guessed database'
    )
}

export function parsePostgresUrl(value: string): {
    readonly host: string
    readonly port: number
    readonly user: string
    readonly database: string
    readonly password: string
    readonly hasPassword: boolean
} {
    let url: URL
    try {
        url = new URL(value)
    } catch {
        throw new Error(
            'The platform database URL is not a valid URL; refusing to use it for a backup'
        )
    }
    if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') {
        throw new Error(
            `The platform database URL must use postgres:// or postgresql://, not '${url.protocol}'`
        )
    }
    const host = stripIpv6Brackets(url.hostname)
    const port = url.port === '' ? 5432 : Number(url.port)
    // `URL` keeps percent-encoding in the credentials/path; libpq wants the
    // decoded value. A malformed escape is a refusal, not a silent guess.
    const user = decodeComponent(url.username)
    const password = decodeComponent(url.password)
    const database =
        decodeComponent(url.pathname.replace(/^\/+/, '')) || user || 'postgres'
    return {
        host,
        port,
        user: user === '' ? 'postgres' : user,
        database,
        password,
        hasPassword: password !== '',
    }
}

function decodeComponent(value: string): string {
    try {
        return decodeURIComponent(value)
    } catch {
        throw new Error(
            'The platform database URL has malformed percent-encoding; refusing to use it for a backup'
        )
    }
}

function stripIpv6Brackets(hostname: string): string {
    return hostname.replace(/^\[/, '').replace(/\]$/, '')
}

function assertNetworkName(network: string): string {
    const value = network.trim()
    if (value === '' || /[\0\r\n]/.test(value)) {
        throw new Error(
            'The platform backup network must be a non-empty Docker network name'
        )
    }
    return value
}

function assertConnection(
    connection: PlatformDbConnection
): PlatformDbConnection {
    const fields: readonly (readonly [string, string])[] = [
        ['host', connection.host],
        ['database', connection.database],
        ['user', connection.user],
    ]
    const invalid = fields.find(
        ([, value]) => value.trim() === '' || /[\0\r\n]/.test(value)
    )
    if (invalid !== undefined) {
        throw new Error(
            `The platform database ${invalid[0]} is missing or contains a control character; refusing to run a backup`
        )
    }
    if (
        !Number.isInteger(connection.port) ||
        connection.port < 1 ||
        connection.port > 65_535
    ) {
        throw new Error(
            'The platform database port is not a valid TCP port; refusing to run a backup'
        )
    }
    if (/[\0\r\n]/.test(connection.password)) {
        throw new Error(
            'The platform database password contains a control character; refusing to pass it to a backup container'
        )
    }
    return connection
}

// ─── Metadata ───────────────────────────────────────────────────────────────

export const platformDbBackupStatusSchema = z.enum([
    'creating',
    'completed',
    'failed',
])
export type PlatformDbBackupStatus = z.output<
    typeof platformDbBackupStatusSchema
>

/**
 * The encryption sidecar. The nonce, tag and plaintext checksum are required to
 * decrypt; the key itself is never stored. A legacy sidecar (no `encryption`
 * field) parses as `unencrypted`.
 */
export const platformDbBackupEncryptionSchema = backupEncryptionSidecarSchema
export type PlatformDbBackupEncryption = z.output<
    typeof platformDbBackupEncryptionSchema
>

export const unencryptedPlatformDbBackup = unencryptedBackupEncryptionSidecar

export const platformDbBackupMetadataSchema = z.object({
    id: z.uuid(),
    createdAt: z.string(),
    sizeBytes: z.number().int().nonnegative(),
    database: z.string(),
    format: z.literal(PLATFORM_DB_BACKUP_FORMAT),
    status: platformDbBackupStatusSchema,
    /** A safe sentence; the password never appears here. */
    error: z.string().nullable(),
    /** SHA-256 of the archive at rest; ciphertext when encrypted. */
    sha256: z.string().regex(SHA256_PATTERN).nullable(),
    /** Encryption marker; the API exposes a subset of these fields. */
    encryption: platformDbBackupEncryptionSchema.default(
        unencryptedPlatformDbBackup()
    ),
    /** The last manual restore drill and a bounded history, newest first. */
    lastDrill: backupDrillResultSchema.nullable().default(null),
    drills: z.array(backupDrillResultSchema).default([]),
    /** Where the returned row was read from; remote rows are discovered in S3. */
    source: z.enum(['local', 'remote']).default('local'),
    /** Which destination a remote-only row came from; null for local rows. */
    sourceDestination: z
        .enum(['primary', 'secondary'])
        .nullable()
        .default(null),
    /** The off-host copy; `not-configured` is a valid local-only state. */
    remote: backupRemoteStateSchema.default(notConfiguredRemote()),
    /** The replica copy; `not-configured` is a valid single-destination state. */
    secondary: backupRemoteStateSchema.default(notConfiguredRemote()),
})
export type PlatformDbBackupMetadata = z.output<
    typeof platformDbBackupMetadataSchema
>
export type PlatformDbBackupEntry = PlatformDbBackupMetadata
export type PlatformDbBackupRemoteState = BackupRemoteState

export function parsePlatformDbBackupMetadata(
    output: string,
    source: 'local' | 'remote' = 'local'
): PlatformDbBackupMetadata | null {
    const parsed = platformDbBackupMetadataSchema.safeParse({
        ...safeObject(safeJsonParse(output.trim())),
        source,
    })
    return parsed.success ? parsed.data : null
}

/** One sidecar per dump; a corrupt line is skipped, not fatal to the list. */
export function parsePlatformDbBackupMetadataLines(
    output: string,
    source: 'local' | 'remote' = 'local'
): PlatformDbBackupMetadata[] {
    const entries: PlatformDbBackupMetadata[] = []
    for (const line of output.split('\n')) {
        const trimmed = line.trim()
        if (trimmed === '') continue
        const parsed = platformDbBackupMetadataSchema.safeParse({
            ...safeObject(safeJsonParse(trimmed)),
            source,
        })
        if (parsed.success) entries.push(parsed.data)
    }
    return entries
}

function safeObject(value: unknown): Record<string, unknown> {
    return typeof value === 'object' && value !== null
        ? (value as Record<string, unknown>)
        : {}
}

function safeJsonParse(value: string): unknown {
    if (value === '') return null
    try {
        return JSON.parse(value) as unknown
    } catch {
        return null
    }
}

export function parseSizeBytes(output: string): number | null {
    const trimmed = output.trim()
    if (!/^\d+$/.test(trimmed)) return null
    const value = Number(trimmed)
    return Number.isSafeInteger(value) ? value : null
}

export function parseSha256(output: string): string | null {
    // `sha256sum <file>` prints `<hex>  <path>`; `cut` is not used, so take
    // the first whitespace-separated token.
    const token = output.trim().split(/\s+/)[0] ?? ''
    return SHA256_PATTERN.test(token) ? token : null
}

/**
 * `psql -tAc "SELECT count(*) …"` prints one integer. The last non-empty line
 * is read so a stray notice on an earlier line does not hide the answer.
 */
export function parsePlatformDbDrillTableCount(output: string): number | null {
    const lines = output
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line !== '')
    const last = lines.at(-1)
    if (last === undefined || !/^\d+$/.test(last)) return null
    const value = Number(last)
    return Number.isSafeInteger(value) ? value : null
}

/**
 * Retention: keep the newest `keep` completed backups; never delete the newest
 * completed one, and never touch an in-flight `creating` sidecar. Failed
 * sidecars are removed because they have no usable archive.
 *
 * When `safety` is supplied, an id whose local archive is already gone but
 * whose remote copy still exists is REMOVED from the plan: the remote copy is
 * the only remaining copy, and automatic retention must not prune it. An
 * explicit delete still works.
 */
export function planPlatformDbBackupRetention(
    backups: readonly PlatformDbBackupMetadata[],
    keep: number,
    safety?: {
        readonly localArchiveIds: ReadonlySet<string>
        readonly remoteCopyIds: ReadonlySet<string>
    }
): string[] {
    const limit = Math.max(1, Math.floor(keep))
    const newestFirst = [...backups].sort(
        (left, right) =>
            Date.parse(right.createdAt) - Date.parse(left.createdAt)
    )
    const completed = newestFirst.filter(
        (backup) => backup.status === 'completed'
    )
    const newestCompleted = completed[0]?.id
    const doomed = new Set<string>()
    for (const [index, backup] of completed.entries()) {
        if (index >= limit && backup.id !== newestCompleted) {
            doomed.add(backup.id)
        }
    }
    for (const backup of newestFirst) {
        if (backup.status === 'failed') doomed.add(backup.id)
    }
    if (safety !== undefined) {
        for (const backup of completed) {
            if (
                doomed.has(backup.id) &&
                !safety.localArchiveIds.has(backup.id) &&
                safety.remoteCopyIds.has(backup.id)
            ) {
                doomed.delete(backup.id)
            }
        }
    }
    return [...doomed]
}

// ─── One-shot containers ────────────────────────────────────────────────────

function mount(
    source: string,
    target: string,
    readOnly: boolean
): Docker.MountSettings {
    return {
        Type: 'volume',
        Source: source,
        Target: target,
        ReadOnly: readOnly,
    }
}

function oneShot(input: {
    readonly operation: string
    readonly backupId: string | null
    readonly command: readonly string[]
    readonly mounts: readonly Docker.MountSettings[]
    readonly network: string
    readonly environment?: readonly string[]
}): CreateContainerOptions {
    const suffix =
        input.backupId === null ? '' : `-${input.backupId.slice(0, 8)}`
    return {
        Image: PLATFORM_DB_BACKUP_IMAGE,
        name: `deployer-platform-db-backup-${input.operation}${suffix}-${Date.now().toString(36)}`,
        Cmd: [...input.command],
        Labels: {
            'deployer.command': 'platform-db-backup',
            'deployer.platform_db_backup_operation': input.operation,
            ...(input.backupId === null
                ? {}
                : { 'deployer.platform_db_backup_id': input.backupId }),
        },
        ...(input.environment === undefined
            ? {}
            : { Env: [...input.environment] }),
        HostConfig: {
            AutoRemove: false,
            // The dump must reach the platform database by its configured
            // host. The network is explicit; it is never the workload overlay.
            NetworkMode: input.network,
            Mounts: input.mounts.slice(),
        },
        Tty: false,
    }
}

/** libpq reads every value below; the password is ONLY here, never argv. */
export function platformDbConnectionEnvironment(
    connection: PlatformDbConnection
): string[] {
    return [
        `PGHOST=${connection.host}`,
        `PGPORT=${String(connection.port)}`,
        `PGUSER=${connection.user}`,
        `PGDATABASE=${connection.database}`,
        ...(connection.hasPassword
            ? [`PGPASSWORD=${connection.password}`]
            : []),
        // Bound a dead host instead of letting a dump hang for the kernel's
        // TCP timeout; the container has no other work to do.
        'PGCONNECT_TIMEOUT=15',
    ]
}

/**
 * `pg_dump --format=custom` into the archive volume.
 *
 * Argv only. The password travels in `Env`; a spec asserts it never appears in
 * `Cmd`, the container name or a label. A caller passes a scratch volume when
 * the archive will be encrypted before it reaches the backup volume; the
 * default keeps the legacy backup-volume path.
 */
export function buildPlatformDbDumpContainer(input: {
    readonly backupId: string
    readonly connection: PlatformDbConnection
    readonly archiveVolume?: string
}): CreateContainerOptions {
    assertSafePlatformDbBackupId(input.backupId)
    return oneShot({
        operation: 'dump',
        backupId: input.backupId,
        command: [
            'pg_dump',
            '--format=custom',
            '--compress=9',
            '--no-owner',
            '--no-privileges',
            '--host',
            input.connection.host,
            '--port',
            String(input.connection.port),
            '--username',
            input.connection.user,
            '--dbname',
            input.connection.database,
            '--file',
            platformDbBackupArchivePath(input.backupId),
        ],
        mounts: [
            mount(
                input.archiveVolume ?? PLATFORM_DB_BACKUP_VOLUME,
                PLATFORM_DB_BACKUP_MOUNT_PATH,
                false
            ),
        ],
        network: input.connection.network,
        environment: platformDbConnectionEnvironment(input.connection),
    })
}

/**
 * `pg_restore --clean --if-exists --single-transaction`.
 *
 * `--clean` drops the objects present in the archive before recreating them;
 * `--single-transaction` makes a failed restore roll back instead of leaving a
 * half-overwritten database. `--no-owner`/`--no-privileges` keep the restore
 * independent of roles that may no longer exist.
 */
export function buildPlatformDbRestoreContainer(input: {
    readonly backupId: string
    readonly connection: PlatformDbConnection
    readonly archiveVolume?: string
}): CreateContainerOptions {
    assertSafePlatformDbBackupId(input.backupId)
    return oneShot({
        operation: 'restore',
        backupId: input.backupId,
        command: [
            'pg_restore',
            '--clean',
            '--if-exists',
            '--single-transaction',
            '--no-owner',
            '--no-privileges',
            '--host',
            input.connection.host,
            '--port',
            String(input.connection.port),
            '--username',
            input.connection.user,
            '--dbname',
            input.connection.database,
            platformDbBackupArchivePath(input.backupId),
        ],
        mounts: [
            mount(
                input.archiveVolume ?? PLATFORM_DB_BACKUP_VOLUME,
                PLATFORM_DB_BACKUP_MOUNT_PATH,
                true
            ),
        ],
        network: input.connection.network,
        environment: platformDbConnectionEnvironment(input.connection),
    })
}

export function buildPlatformDbDownloadContainer(
    backupId: string,
    archiveVolume: string = PLATFORM_DB_BACKUP_VOLUME
): CreateContainerOptions {
    assertSafePlatformDbBackupId(backupId)
    return oneShot({
        operation: 'download',
        backupId,
        command: ['base64', platformDbBackupArchivePath(backupId)],
        mounts: [mount(archiveVolume, PLATFORM_DB_BACKUP_MOUNT_PATH, true)],
        network: 'none',
    })
}

/**
 * A short-lived writer container. The ciphertext (or staged plaintext) is
 * streamed to `base64 -d` over `exec` stdin, never through the container
 * environment: a multi-megabyte archive would exceed the kernel's argv/env
 * limit. The mount is the backup volume for a ciphertext write or a scratch
 * volume for a decrypt.
 */
export function buildPlatformDbArchiveWriterContainer(input: {
    readonly backupId: string
    readonly archiveVolume?: string
}): CreateContainerOptions {
    assertSafePlatformDbBackupId(input.backupId)
    return oneShot({
        operation: 'write-archive',
        backupId: input.backupId,
        command: ['sleep', '3600'],
        mounts: [
            mount(
                input.archiveVolume ?? PLATFORM_DB_BACKUP_VOLUME,
                PLATFORM_DB_BACKUP_MOUNT_PATH,
                false
            ),
        ],
        network: 'none',
    })
}

export function buildPlatformDbDeleteContainer(
    backupId: string
): CreateContainerOptions {
    assertSafePlatformDbBackupId(backupId)
    return oneShot({
        operation: 'delete',
        backupId,
        command: [
            'rm',
            '-f',
            platformDbBackupArchivePath(backupId),
            platformDbBackupMetadataPath(backupId),
        ],
        mounts: [
            mount(
                PLATFORM_DB_BACKUP_VOLUME,
                PLATFORM_DB_BACKUP_MOUNT_PATH,
                false
            ),
        ],
        network: 'none',
    })
}

export function buildPlatformDbReadMetadataContainer(
    backupId: string
): CreateContainerOptions {
    assertSafePlatformDbBackupId(backupId)
    return oneShot({
        operation: 'read-metadata',
        backupId,
        command: ['cat', platformDbBackupMetadataPath(backupId)],
        mounts: [
            mount(
                PLATFORM_DB_BACKUP_VOLUME,
                PLATFORM_DB_BACKUP_MOUNT_PATH,
                true
            ),
        ],
        network: 'none',
    })
}

/**
 * One sidecar per dump, one per line. `find` is a binary, not a shell: the argv
 * is fixed and there is nothing client-supplied to interpolate.
 */
export function buildPlatformDbListMetadataContainer(): CreateContainerOptions {
    return oneShot({
        operation: 'list-metadata',
        backupId: null,
        command: [
            'find',
            PLATFORM_DB_BACKUP_MOUNT_PATH,
            '-name',
            '*.json',
            '-exec',
            'cat',
            '{}',
            ';',
            '-exec',
            'echo',
            ';',
        ],
        mounts: [
            mount(
                PLATFORM_DB_BACKUP_VOLUME,
                PLATFORM_DB_BACKUP_MOUNT_PATH,
                true
            ),
        ],
        network: 'none',
    })
}

export function buildPlatformDbStatContainer(
    backupId: string,
    archiveVolume: string = PLATFORM_DB_BACKUP_VOLUME
): CreateContainerOptions {
    assertSafePlatformDbBackupId(backupId)
    return oneShot({
        operation: 'stat',
        backupId,
        command: ['stat', '-c', '%s', platformDbBackupArchivePath(backupId)],
        mounts: [mount(archiveVolume, PLATFORM_DB_BACKUP_MOUNT_PATH, true)],
        network: 'none',
    })
}

export function buildPlatformDbSha256Container(
    backupId: string,
    archiveVolume: string = PLATFORM_DB_BACKUP_VOLUME
): CreateContainerOptions {
    assertSafePlatformDbBackupId(backupId)
    return oneShot({
        operation: 'sha256',
        backupId,
        command: ['sha256sum', platformDbBackupArchivePath(backupId)],
        mounts: [mount(archiveVolume, PLATFORM_DB_BACKUP_MOUNT_PATH, true)],
        network: 'none',
    })
}

/**
 * Writes the sidecar. The only script in this file: a redirect is the one thing
 * argv cannot express. The script is constant and expands a generated UUID
 * (`$1`) and our own JSON (`$METADATA_JSON`); no client string is interpolated.
 */
export function buildPlatformDbWriteMetadataContainer(input: {
    readonly backupId: string
    readonly metadata: PlatformDbBackupMetadata
}): CreateContainerOptions {
    assertSafePlatformDbBackupId(input.backupId)
    return oneShot({
        operation: 'write-metadata',
        backupId: input.backupId,
        command: [
            'sh',
            '-c',
            'printf "%s" "$METADATA_JSON" > "/backups/$1.json"',
            'write-metadata',
            input.backupId,
        ],
        mounts: [
            mount(
                PLATFORM_DB_BACKUP_VOLUME,
                PLATFORM_DB_BACKUP_MOUNT_PATH,
                false
            ),
        ],
        network: 'none',
        environment: [`METADATA_JSON=${JSON.stringify(input.metadata)}`],
    })
}

/**
 * libpq environment for drill ADMIN commands (`createdb`/`dropdb`). It points
 * `PGDATABASE` at the maintenance database `postgres`, never at the live
 * platform database: a drill must not open the live database at all.
 */
export function platformDbDrillAdminEnvironment(
    connection: PlatformDbConnection
): string[] {
    return [
        `PGHOST=${connection.host}`,
        `PGPORT=${String(connection.port)}`,
        `PGUSER=${connection.user}`,
        ...(connection.hasPassword
            ? [`PGPASSWORD=${connection.password}`]
            : []),
        'PGCONNECT_TIMEOUT=15',
        'PGDATABASE=postgres',
    ]
}

function drillConnection(
    connection: PlatformDbConnection,
    drillDatabase: string
): PlatformDbConnection {
    assertSafeDrillDatabase(drillDatabase)
    return { ...connection, database: drillDatabase }
}

/** `createdb` the generated scratch database. */
export function buildPlatformDbDrillCreateContainer(input: {
    readonly connection: PlatformDbConnection
    readonly drillDatabase: string
}): CreateContainerOptions {
    assertSafeDrillDatabase(input.drillDatabase)
    return oneShot({
        operation: 'drill-create',
        backupId: null,
        command: [
            'createdb',
            '--host',
            input.connection.host,
            '--port',
            String(input.connection.port),
            '--username',
            input.connection.user,
            '--maintenance-db',
            'postgres',
            input.drillDatabase,
        ],
        mounts: [],
        network: input.connection.network,
        environment: platformDbDrillAdminEnvironment(input.connection),
    })
}

/**
 * Restore into the scratch database only. `--exit-on-error` makes a partial
 * restore a failed drill instead of a misleading table count.
 */
export function buildPlatformDbDrillRestoreContainer(input: {
    readonly backupId: string
    readonly connection: PlatformDbConnection
    readonly drillDatabase: string
    readonly archiveVolume: string
}): CreateContainerOptions {
    assertSafePlatformDbBackupId(input.backupId)
    assertSafeDrillDatabase(input.drillDatabase)
    return oneShot({
        operation: 'drill-restore',
        backupId: input.backupId,
        command: [
            'pg_restore',
            '--no-owner',
            '--no-privileges',
            '--single-transaction',
            '--exit-on-error',
            '--host',
            input.connection.host,
            '--port',
            String(input.connection.port),
            '--username',
            input.connection.user,
            '--dbname',
            input.drillDatabase,
            platformDbBackupArchivePath(input.backupId),
        ],
        mounts: [
            mount(input.archiveVolume, PLATFORM_DB_BACKUP_MOUNT_PATH, true),
        ],
        network: input.connection.network,
        environment: platformDbConnectionEnvironment(
            drillConnection(input.connection, input.drillDatabase)
        ),
    })
}

/** A minimal sanity query: public-schema table count from the scratch database. */
export function buildPlatformDbDrillVerifyContainer(input: {
    readonly connection: PlatformDbConnection
    readonly drillDatabase: string
}): CreateContainerOptions {
    assertSafeDrillDatabase(input.drillDatabase)
    return oneShot({
        operation: 'drill-verify',
        backupId: null,
        command: [
            'psql',
            '--host',
            input.connection.host,
            '--port',
            String(input.connection.port),
            '--username',
            input.connection.user,
            '--dbname',
            input.drillDatabase,
            '--no-psqlrc',
            '--tuples-only',
            '--no-align',
            '--command',
            "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public'",
        ],
        mounts: [],
        network: input.connection.network,
        environment: platformDbConnectionEnvironment(
            drillConnection(input.connection, input.drillDatabase)
        ),
    })
}

/** Always runs after a drill; a scratch database must not outlive its attempt. */
export function buildPlatformDbDrillDropContainer(input: {
    readonly connection: PlatformDbConnection
    readonly drillDatabase: string
}): CreateContainerOptions {
    assertSafeDrillDatabase(input.drillDatabase)
    return oneShot({
        operation: 'drill-drop',
        backupId: null,
        command: [
            'dropdb',
            '--if-exists',
            '--force',
            '--host',
            input.connection.host,
            '--port',
            String(input.connection.port),
            '--username',
            input.connection.user,
            input.drillDatabase,
        ],
        mounts: [],
        network: input.connection.network,
        environment: platformDbDrillAdminEnvironment(input.connection),
    })
}

/** A download name with no path grammar: the database name is sanitized. */
export function platformDbBackupFilename(
    metadata: PlatformDbBackupMetadata
): string {
    const database =
        metadata.database
            .replace(/[^a-zA-Z0-9._-]/g, '-')
            .replace(/^-+|-+$/g, '')
            .slice(0, 80) || 'platform-db'
    return `${database}-${metadata.id.slice(0, 8)}.dump`
}

/**
 * Turn a container's failure output into a sentence that cannot contain the
 * database password. The output is bounded, and URL credentials or a bare
 * password occurrence are redacted before it is returned or stored.
 */
export function safePlatformDbBackupError(
    output: string,
    password: string
): string {
    let safe = output
    if (password !== '') safe = safe.split(password).join('[redacted]')
    safe = safe
        .replace(/(postgres(?:ql)?:\/\/)[^\s/@]*@/gi, '$1[redacted]@')
        .replace(/PGPASSWORD=\S+/g, 'PGPASSWORD=[redacted]')
    const trimmed = safe.trim()
    if (trimmed === '') return 'the command exited without output'
    return trimmed.length > 800 ? `…${trimmed.slice(-800)}` : trimmed
}
