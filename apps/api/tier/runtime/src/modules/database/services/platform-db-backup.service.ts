import { randomUUID } from 'node:crypto'

import { Context, Effect } from 'effect'

import type { PlatformRole } from '@deployer/auth'
import {
    DockerEngine,
    type CreateContainerOptions,
    type DockerEngineShape,
} from '@deployer/docker'

import {
    RuntimeConflict,
    RuntimeForbidden,
    RuntimeInvalid,
    RuntimeNotFound,
} from '../../../core/runtime.errors'
import { PlatformDbBackupConfigPort } from '../platform-db-backup.ports'
import {
    assertSafePlatformDbBackupId,
    buildPlatformDbDeleteContainer,
    buildPlatformDbDownloadContainer,
    buildPlatformDbDumpContainer,
    buildPlatformDbListMetadataContainer,
    buildPlatformDbReadMetadataContainer,
    buildPlatformDbRestoreContainer,
    buildPlatformDbSha256Container,
    buildPlatformDbStatContainer,
    buildPlatformDbWriteMetadataContainer,
    MAX_PLATFORM_DB_BACKUP_DOWNLOAD_BYTES,
    parsePlatformDbBackupMetadata,
    parsePlatformDbBackupMetadataLines,
    parseSha256,
    parseSizeBytes,
    planPlatformDbBackupRetention,
    platformDbBackupFilename,
    PLATFORM_DB_BACKUP_VOLUME,
    safePlatformDbBackupError,
    type PlatformDbBackupMetadata,
    type PlatformDbConnection,
} from '../platform-db-backup.rules'

/** The platform roles allowed to see, create, restore or delete platform backups. */
export const PLATFORM_DB_BACKUP_ROLES: readonly PlatformRole[] = [
    'superAdmin',
    'admin',
    'operator',
]

export type PlatformDbBackupAccess = {
    readonly requesterPlatformRole: PlatformRole | null
}

export type PlatformDbBackupListResult = {
    readonly backups: PlatformDbBackupMetadata[]
    readonly retentionKeep: number
}

export type PlatformDbBackupDownloadResult = {
    readonly backupId: string
    readonly filename: string
    readonly contentType: 'application/octet-stream'
    /** Base64-encoded custom-format dump, bounded by the runtime. */
    readonly content: string
    readonly sizeBytes: number
}

export type PlatformDbBackupRestoreInput = PlatformDbBackupAccess & {
    readonly backupId: string
    /** Explicit overwrite confirmation. Absent/false is a refusal. */
    readonly confirm: boolean
}

export type PlatformDbBackupRestoreResult = {
    readonly backupId: string
    readonly database: string
    readonly restoredAt: string
    readonly message: string
}

type OneShotResult = {
    readonly exitCode: number
    readonly output: string
}

export type PlatformDbBackupShape = {
    /** Every sidecar in `deployer-db-backups`, newest first. */
    readonly listBackups: (
        input: PlatformDbBackupAccess
    ) => Effect.Effect<
        PlatformDbBackupListResult,
        unknown,
        DockerEngine | PlatformDbBackupConfigPort
    >
    /** Run `pg_dump` against the configured global database. */
    readonly createBackup: (
        input: PlatformDbBackupAccess
    ) => Effect.Effect<
        PlatformDbBackupMetadata,
        unknown,
        DockerEngine | PlatformDbBackupConfigPort
    >
    /** Same dump without a caller-role check: the scheduler owns the trigger. */
    readonly createScheduledBackup: () => Effect.Effect<
        PlatformDbBackupMetadata,
        unknown,
        DockerEngine | PlatformDbBackupConfigPort
    >
    /** The archive as base64, for the console's download. */
    readonly downloadBackup: (
        input: PlatformDbBackupAccess & { readonly backupId: string }
    ) => Effect.Effect<
        PlatformDbBackupDownloadResult,
        unknown,
        DockerEngine | PlatformDbBackupConfigPort
    >
    /** Overwrite the platform database from an archive; refuses without `confirm: true`. */
    readonly restoreBackup: (
        input: PlatformDbBackupRestoreInput
    ) => Effect.Effect<
        PlatformDbBackupRestoreResult,
        unknown,
        DockerEngine | PlatformDbBackupConfigPort
    >
    readonly deleteBackup: (
        input: PlatformDbBackupAccess & { readonly backupId: string }
    ) => Effect.Effect<
        { readonly success: boolean; readonly message: string },
        unknown,
        DockerEngine | PlatformDbBackupConfigPort
    >
}

/**
 * Platform self-backup.
 *
 * ── THE CONNECTION IS THE PLATFORM'S OWN ───────────────────────────────────
 * The dump target comes from `PlatformDbBackupConfigPort`, which reads the
 * same `MANAGED_GLOBAL_DB_*` block and node `database_url` the global pool
 * resolves. If neither exists the operation refuses; it never guesses.
 *
 * ── THE PASSWORD ───────────────────────────────────────────────────────────
 * `PGPASSWORD` is passed in the container environment. It is never in argv, a
 * container name, a label, a sidecar or an error sentence (`safePlatformDbBackupError`
 * redacts it before the message is stored or returned).
 *
 * ── RESTORE IS EXPLICIT AND DESTRUCTIVE ────────────────────────────────────
 * `confirm: true` is required. The refusal names the database that would be
 * overwritten. A confirmed restore runs `pg_restore --clean --if-exists
 * --single-transaction`; it is never scheduled.
 *
 * ── RETENTION ──────────────────────────────────────────────────────────────
 * After a successful dump the runtime keeps the newest N completed backups
 * (`PLATFORM_DB_BACKUP_KEEP`, default 7). The newest completed backup is never
 * deleted, even when the configured count is lower.
 */
export class PlatformDbBackupService extends Context.Service<
    PlatformDbBackupService,
    PlatformDbBackupShape
>()('runtime/PlatformDbBackupService') {
    static readonly live = class PlatformDbBackupServiceImpl implements PlatformDbBackupShape {
        listBackups(
            input: PlatformDbBackupAccess
        ): ReturnType<PlatformDbBackupShape['listBackups']> {
            return Effect.gen({ self: this }, function* () {
                yield* this.assertPlatformOperator(input.requesterPlatformRole)
                const config = yield* PlatformDbBackupConfigPort
                const docker = yield* DockerEngine

                // A read must not create the platform volume. No volume means
                // no backups; the first create prepares it.
                const exists = yield* docker.volumes
                    .inspect(PLATFORM_DB_BACKUP_VOLUME)
                    .pipe(
                        Effect.map(() => true),
                        Effect.catchTag('DockerNotFound', () =>
                            Effect.succeed(false)
                        )
                    )
                if (!exists) {
                    return {
                        backups: [],
                        retentionKeep: config.retentionKeep(),
                    }
                }

                const listed = yield* this.runOneShot(
                    docker,
                    buildPlatformDbListMetadataContainer()
                )
                if (listed.exitCode !== 0) {
                    return yield* new RuntimeConflict({
                        reason: `The platform backup volume could not be listed: ${tail(listed.output)}`,
                    })
                }
                const backups = parsePlatformDbBackupMetadataLines(
                    listed.output
                ).sort(
                    (left, right) =>
                        Date.parse(right.createdAt) - Date.parse(left.createdAt)
                )
                return { backups, retentionKeep: config.retentionKeep() }
            })
        }

        createBackup(
            input: PlatformDbBackupAccess
        ): ReturnType<PlatformDbBackupShape['createBackup']> {
            return Effect.gen({ self: this }, function* () {
                yield* this.assertPlatformOperator(input.requesterPlatformRole)
                const config = yield* PlatformDbBackupConfigPort
                const connection = yield* config.connection()
                return yield* this.createWithConnection(
                    connection,
                    config.retentionKeep()
                )
            })
        }

        createScheduledBackup(): ReturnType<
            PlatformDbBackupShape['createScheduledBackup']
        > {
            return Effect.gen({ self: this }, function* () {
                const config = yield* PlatformDbBackupConfigPort
                const connection = yield* config.connection()
                return yield* this.createWithConnection(
                    connection,
                    config.retentionKeep()
                )
            })
        }

        downloadBackup(
            input: PlatformDbBackupAccess & { readonly backupId: string }
        ): ReturnType<PlatformDbBackupShape['downloadBackup']> {
            return Effect.gen({ self: this }, function* () {
                yield* this.assertPlatformOperator(input.requesterPlatformRole)
                yield* this.validateBackupId(input.backupId)
                const docker = yield* DockerEngine

                const metadata = yield* this.readMetadata(
                    docker,
                    input.backupId
                )
                if (metadata === null) {
                    return yield* new RuntimeNotFound({
                        reason: `Platform database backup '${input.backupId}' was not found`,
                    })
                }
                if (metadata.status !== 'completed') {
                    return yield* new RuntimeConflict({
                        reason: `Platform database backup '${input.backupId}' is ${metadata.status}; there is no archive to download`,
                    })
                }

                const sizeBytes = yield* this.statArchive(
                    docker,
                    input.backupId
                )
                if (sizeBytes === null) {
                    return yield* new RuntimeNotFound({
                        reason: `The archive for platform database backup '${input.backupId}' is missing`,
                    })
                }
                if (sizeBytes > MAX_PLATFORM_DB_BACKUP_DOWNLOAD_BYTES) {
                    return yield* new RuntimeInvalid({
                        reason: `Platform database backup '${input.backupId}' is ${String(sizeBytes)} bytes; downloads are limited to ${String(MAX_PLATFORM_DB_BACKUP_DOWNLOAD_BYTES)} bytes until object storage is added`,
                    })
                }

                const downloaded = yield* this.runOneShot(
                    docker,
                    buildPlatformDbDownloadContainer(input.backupId)
                )
                if (downloaded.exitCode !== 0) {
                    return yield* new RuntimeConflict({
                        reason: `Platform database backup '${input.backupId}' could not be read: ${tail(downloaded.output)}`,
                    })
                }
                const content = downloaded.output.replace(/\s+/g, '')
                if (sizeBytes > 0 && content === '') {
                    return yield* new RuntimeConflict({
                        reason: `Platform database backup '${input.backupId}' produced no download content`,
                    })
                }
                return {
                    backupId: input.backupId,
                    filename: platformDbBackupFilename(metadata),
                    contentType: 'application/octet-stream' as const,
                    content,
                    sizeBytes,
                }
            })
        }

        restoreBackup(
            input: PlatformDbBackupRestoreInput
        ): ReturnType<PlatformDbBackupShape['restoreBackup']> {
            return Effect.gen({ self: this }, function* () {
                yield* this.assertPlatformOperator(input.requesterPlatformRole)
                yield* this.validateBackupId(input.backupId)
                const docker = yield* DockerEngine

                const metadata = yield* this.readMetadata(
                    docker,
                    input.backupId
                )
                if (metadata === null) {
                    return yield* new RuntimeNotFound({
                        reason: `Platform database backup '${input.backupId}' was not found`,
                    })
                }
                if (metadata.status !== 'completed') {
                    return yield* new RuntimeConflict({
                        reason: `Platform database backup '${input.backupId}' is ${metadata.status}; it cannot be restored`,
                    })
                }

                // A restore overwrites the platform's own database. Refuse
                // BEFORE resolving a connection or starting a container: the
                // destructive operation must never be one missing flag away.
                if (!input.confirm) {
                    return yield* new RuntimeInvalid({
                        reason: `Restoring platform database backup '${input.backupId}' runs pg_restore --clean --if-exists against database '${metadata.database}'. This overwrites the platform's own data and can leave the platform unusable until the restore finishes. Pass confirm: true to proceed.`,
                    })
                }

                const sizeBytes = yield* this.statArchive(
                    docker,
                    input.backupId
                )
                if (sizeBytes === null) {
                    return yield* new RuntimeNotFound({
                        reason: `The archive for platform database backup '${input.backupId}' is missing`,
                    })
                }
                if (metadata.sha256 === null) {
                    return yield* new RuntimeConflict({
                        reason: `Platform database backup '${input.backupId}' has no recorded SHA-256; refusing to restore an unverified archive`,
                    })
                }
                const checksum = yield* this.sha256Archive(
                    docker,
                    input.backupId
                )
                if (checksum === null) {
                    return yield* new RuntimeConflict({
                        reason: `The archive for platform database backup '${input.backupId}' could not be checksummed; refusing to restore an unverified archive`,
                    })
                }
                if (checksum !== metadata.sha256) {
                    return yield* new RuntimeConflict({
                        reason: `The archive for platform database backup '${input.backupId}' does not match its recorded SHA-256; refusing to restore a corrupt archive`,
                    })
                }

                const config = yield* PlatformDbBackupConfigPort
                const connection = yield* config.connection()
                const restored = yield* this.runOneShot(
                    docker,
                    buildPlatformDbRestoreContainer({
                        backupId: input.backupId,
                        connection,
                    })
                )
                if (restored.exitCode !== 0) {
                    return yield* new RuntimeConflict({
                        reason: `Restoring platform database backup '${input.backupId}' failed: ${safePlatformDbBackupError(restored.output, connection.password)}`,
                    })
                }

                return {
                    backupId: input.backupId,
                    database: metadata.database,
                    restoredAt: new Date().toISOString(),
                    message: `Restored platform database backup '${input.backupId}' into database '${metadata.database}'. The platform database was overwritten; restart services that report a broken connection.`,
                }
            })
        }

        deleteBackup(
            input: PlatformDbBackupAccess & { readonly backupId: string }
        ): ReturnType<PlatformDbBackupShape['deleteBackup']> {
            return Effect.gen({ self: this }, function* () {
                yield* this.assertPlatformOperator(input.requesterPlatformRole)
                yield* this.validateBackupId(input.backupId)
                const docker = yield* DockerEngine

                const metadata = yield* this.readMetadata(
                    docker,
                    input.backupId
                )
                if (metadata === null) {
                    return yield* new RuntimeNotFound({
                        reason: `Platform database backup '${input.backupId}' was not found`,
                    })
                }

                const removed = yield* this.runOneShot(
                    docker,
                    buildPlatformDbDeleteContainer(input.backupId)
                )
                if (removed.exitCode !== 0) {
                    return yield* new RuntimeConflict({
                        reason: `Platform database backup '${input.backupId}' could not be deleted: ${tail(removed.output)}`,
                    })
                }
                return {
                    success: true,
                    message: `Deleted platform database backup '${input.backupId}' of database '${metadata.database}'`,
                }
            })
        }

        /** One dump, its size/checksum sidecar, then retention. */
        private createWithConnection(
            connection: PlatformDbConnection,
            retentionKeep: number
        ): Effect.Effect<PlatformDbBackupMetadata, unknown, DockerEngine> {
            return Effect.gen({ self: this }, function* () {
                const docker = yield* DockerEngine
                yield* this.ensureBackupVolume(docker)

                const id = randomUUID()
                const createdAt = new Date().toISOString()
                const dumped = yield* this.runOneShot(
                    docker,
                    buildPlatformDbDumpContainer({
                        backupId: id,
                        connection,
                    })
                )
                if (dumped.exitCode !== 0) {
                    const error = safePlatformDbBackupError(
                        dumped.output,
                        connection.password
                    )
                    yield* this.deleteArtifacts(docker, id)
                    yield* this.writeFailedMetadata(docker, {
                        id,
                        createdAt,
                        database: connection.database,
                        error,
                    })
                    return yield* new RuntimeConflict({
                        reason: `Dumping platform database '${connection.database}' failed: ${error}`,
                    })
                }

                const sizeBytes = yield* this.statArchive(docker, id)
                if (sizeBytes === null || sizeBytes === 0) {
                    const error =
                        'the dump was written but its size was zero or unreadable'
                    yield* this.deleteArtifacts(docker, id)
                    yield* this.writeFailedMetadata(docker, {
                        id,
                        createdAt,
                        database: connection.database,
                        error,
                    })
                    return yield* new RuntimeConflict({
                        reason: `Dumping platform database '${connection.database}' produced no usable archive`,
                    })
                }

                const sha256 = yield* this.sha256Archive(docker, id)
                if (sha256 === null) {
                    const error =
                        'the dump was written but its SHA-256 could not be computed'
                    yield* this.deleteArtifacts(docker, id)
                    yield* this.writeFailedMetadata(docker, {
                        id,
                        createdAt,
                        database: connection.database,
                        error,
                    })
                    return yield* new RuntimeConflict({
                        reason: `Dumping platform database '${connection.database}' produced an archive with no readable checksum`,
                    })
                }

                const metadata: PlatformDbBackupMetadata = {
                    id,
                    createdAt,
                    sizeBytes,
                    database: connection.database,
                    format: 'custom',
                    status: 'completed',
                    error: null,
                    sha256,
                }
                const written = yield* this.runOneShot(
                    docker,
                    buildPlatformDbWriteMetadataContainer({
                        backupId: id,
                        metadata,
                    })
                )
                if (written.exitCode !== 0) {
                    yield* this.deleteArtifacts(docker, id)
                    return yield* new RuntimeConflict({
                        reason: `The platform database dump was written but its metadata could not be recorded: ${tail(written.output)}`,
                    })
                }

                // Retention is best effort: a pruning failure must not turn a
                // successful backup into a failed one.
                yield* this.prune(docker, retentionKeep).pipe(Effect.ignore)
                return metadata
            })
        }

        private assertPlatformOperator(
            role: PlatformRole | null
        ): Effect.Effect<void, RuntimeForbidden> {
            if (role !== null && PLATFORM_DB_BACKUP_ROLES.includes(role)) {
                return Effect.void
            }
            return Effect.fail(
                new RuntimeForbidden({
                    reason: 'Platform database backups can only be managed by a platform administrator or operator',
                })
            )
        }

        private ensureBackupVolume(
            docker: DockerEngineShape
        ): Effect.Effect<void, RuntimeConflict> {
            return Effect.gen(function* () {
                yield* docker.volumes.ensure(PLATFORM_DB_BACKUP_VOLUME)
                yield* docker.volumes.inspect(PLATFORM_DB_BACKUP_VOLUME)
            }).pipe(
                Effect.mapError(
                    (cause) =>
                        new RuntimeConflict({
                            reason: `The platform backup volume '${PLATFORM_DB_BACKUP_VOLUME}' could not be prepared: ${reasonOf(cause)}`,
                        })
                )
            )
        }

        private readMetadata(
            docker: DockerEngineShape,
            backupId: string
        ): Effect.Effect<PlatformDbBackupMetadata | null, unknown> {
            return Effect.gen({ self: this }, function* () {
                const result = yield* this.runOneShot(
                    docker,
                    buildPlatformDbReadMetadataContainer(backupId)
                )
                if (result.exitCode !== 0) return null
                const metadata = parsePlatformDbBackupMetadata(result.output)
                if (metadata === null) {
                    return yield* new RuntimeConflict({
                        reason: `Platform database backup '${backupId}' has unreadable metadata`,
                    })
                }
                if (metadata.id !== backupId) {
                    // A sidecar that names another id is not this backup;
                    // never confirm it to the caller.
                    return null
                }
                return metadata
            })
        }

        private statArchive(
            docker: DockerEngineShape,
            backupId: string
        ): Effect.Effect<number | null, unknown> {
            return Effect.gen({ self: this }, function* () {
                const result = yield* this.runOneShot(
                    docker,
                    buildPlatformDbStatContainer(backupId)
                )
                if (result.exitCode !== 0) return null
                return parseSizeBytes(result.output)
            })
        }

        private sha256Archive(
            docker: DockerEngineShape,
            backupId: string
        ): Effect.Effect<string | null, unknown> {
            return Effect.gen({ self: this }, function* () {
                const result = yield* this.runOneShot(
                    docker,
                    buildPlatformDbSha256Container(backupId)
                )
                if (result.exitCode !== 0) return null
                return parseSha256(result.output)
            })
        }

        private prune(
            docker: DockerEngineShape,
            keep: number
        ): Effect.Effect<void, unknown> {
            return Effect.gen({ self: this }, function* () {
                const listed = yield* this.runOneShot(
                    docker,
                    buildPlatformDbListMetadataContainer()
                )
                if (listed.exitCode !== 0) return
                const backups = parsePlatformDbBackupMetadataLines(
                    listed.output
                )
                const doomed = planPlatformDbBackupRetention(backups, keep)
                for (const id of doomed) {
                    yield* this.runOneShot(
                        docker,
                        buildPlatformDbDeleteContainer(id)
                    ).pipe(Effect.ignore)
                }
            }).pipe(
                Effect.catchCause((cause) =>
                    Effect.logWarning(
                        `Platform database backup retention failed: ${String(cause)}`
                    )
                )
            )
        }

        private deleteArtifacts(
            docker: DockerEngineShape,
            backupId: string
        ): Effect.Effect<void> {
            return this.runOneShot(
                docker,
                buildPlatformDbDeleteContainer(backupId)
            ).pipe(Effect.ignore)
        }

        /**
         * Best-effort failed sidecar so the operator sees why a dump failed.
         * The error already passed through the password redactor.
         */
        private writeFailedMetadata(
            docker: DockerEngineShape,
            input: {
                readonly id: string
                readonly createdAt: string
                readonly database: string
                readonly error: string
            }
        ): Effect.Effect<void> {
            const metadata: PlatformDbBackupMetadata = {
                id: input.id,
                createdAt: input.createdAt,
                sizeBytes: 0,
                database: input.database,
                format: 'custom',
                status: 'failed',
                error: input.error,
                sha256: null,
            }
            return this.runOneShot(
                docker,
                buildPlatformDbWriteMetadataContainer({
                    backupId: input.id,
                    metadata,
                })
            ).pipe(Effect.ignore)
        }

        /**
         * One throwaway container. Its image is pulled by the engine on first
         * use; the container is always removed, and a non-zero exit is returned
         * as data so the caller can say which operation failed.
         */
        private runOneShot(
            docker: DockerEngineShape,
            options: CreateContainerOptions
        ): Effect.Effect<OneShotResult, unknown> {
            return Effect.gen(function* () {
                const created = yield* docker.containers.create(options)
                return yield* Effect.gen(function* () {
                    yield* docker.containers.start(created.id)
                    const exitCode = yield* docker.containers.wait(created.id)
                    const output = yield* docker.logs
                        .read(created.id, {
                            stdout: true,
                            stderr: true,
                        })
                        .pipe(Effect.catch(() => Effect.succeed('')))
                    return { exitCode, output }
                }).pipe(
                    Effect.ensuring(
                        docker.containers.remove(created.id).pipe(Effect.ignore)
                    )
                )
            })
        }

        private validateBackupId(
            id: string
        ): Effect.Effect<void, RuntimeInvalid> {
            return Effect.try({
                try: () => {
                    assertSafePlatformDbBackupId(id)
                },
                catch: () =>
                    new RuntimeInvalid({
                        reason: `'${id}' is not a valid platform database backup id`,
                    }),
            })
        }
    }
}

function reasonOf(cause: unknown): string {
    return cause instanceof Error ? cause.message : String(cause)
}

/** A container's log tail, bounded so an error message stays a sentence. */
function tail(output: string): string {
    const trimmed = output.trim()
    if (trimmed === '') return 'the command exited without output'
    return trimmed.length > 800 ? `…${trimmed.slice(-800)}` : trimmed
}
