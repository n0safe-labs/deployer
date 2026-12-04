import { randomUUID } from 'node:crypto'

import { Context, Effect } from 'effect'

import type { PlatformRole } from '@deployer/auth'
import { sha256Hex } from '@deployer/capabilities'
import {
    DockerEngine,
    type CreateContainerOptions,
    type DockerEngineShape,
} from '@deployer/docker'
import {
    notConfiguredRemote,
    type BackupDestinationStatus,
} from '@deployer/runtime-contracts'

import {
    backupDestinationLabel,
    platformDbBackupObjectKeys,
    platformDbBackupListPrefix,
    safeBackupRemoteError,
} from '../../../core/backup/backup-destination.rules'
import { BackupDestination } from '../../../core/backup/backup-destination.service'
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
    buildPlatformDbWriteArchiveContainer,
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
    /** The off-host destination's configured/healthy state; never contains a secret. */
    readonly destination: BackupDestinationStatus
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

export type PlatformDbBackupCopyResult = {
    readonly backup: PlatformDbBackupMetadata
    readonly message: string
}

type OneShotResult = {
    readonly exitCode: number
    readonly output: string
}

export type PlatformDbBackupShape = {
    /** Every sidecar in `deployer-db-backups`, merged with remote-only sidecars. */
    readonly listBackups: (
        input: PlatformDbBackupAccess
    ) => Effect.Effect<
        PlatformDbBackupListResult,
        unknown,
        DockerEngine | PlatformDbBackupConfigPort | BackupDestination
    >
    /** Run `pg_dump` against the configured global database. */
    readonly createBackup: (
        input: PlatformDbBackupAccess
    ) => Effect.Effect<
        PlatformDbBackupMetadata,
        unknown,
        DockerEngine | PlatformDbBackupConfigPort | BackupDestination
    >
    /** Same dump without a caller-role check: the scheduler owns the trigger. */
    readonly createScheduledBackup: () => Effect.Effect<
        PlatformDbBackupMetadata,
        unknown,
        DockerEngine | PlatformDbBackupConfigPort | BackupDestination
    >
    /** The archive as base64, for the console's download. */
    readonly downloadBackup: (
        input: PlatformDbBackupAccess & { readonly backupId: string }
    ) => Effect.Effect<
        PlatformDbBackupDownloadResult,
        unknown,
        DockerEngine | PlatformDbBackupConfigPort | BackupDestination
    >
    /** Overwrite the platform database from an archive; refuses without `confirm: true`. */
    readonly restoreBackup: (
        input: PlatformDbBackupRestoreInput
    ) => Effect.Effect<
        PlatformDbBackupRestoreResult,
        unknown,
        DockerEngine | PlatformDbBackupConfigPort | BackupDestination
    >
    readonly deleteBackup: (
        input: PlatformDbBackupAccess & { readonly backupId: string }
    ) => Effect.Effect<
        { readonly success: boolean; readonly message: string },
        unknown,
        DockerEngine | PlatformDbBackupConfigPort | BackupDestination
    >
    /** Copy a local-only archive to the configured destination (the later opt-in). */
    readonly copyToDestination: (
        input: PlatformDbBackupAccess & { readonly backupId: string }
    ) => Effect.Effect<
        PlatformDbBackupCopyResult,
        unknown,
        DockerEngine | PlatformDbBackupConfigPort | BackupDestination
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
                const destination = yield* BackupDestination
                const destinationStatus = yield* destination.status()

                // A read must not create the platform volume. No volume means
                // no local backups; remote-only rows may still exist.
                const exists = yield* docker.volumes
                    .inspect(PLATFORM_DB_BACKUP_VOLUME)
                    .pipe(
                        Effect.map(() => true),
                        Effect.catchTag('DockerNotFound', () =>
                            Effect.succeed(false)
                        )
                    )
                const local = exists ? yield* this.listLocalBackups(docker) : []
                const remote = yield* this.listRemoteBackups(destinationStatus)
                const byId = new Map<string, PlatformDbBackupMetadata>()
                for (const backup of remote) byId.set(backup.id, backup)
                // A local sidecar is the authority for an id that exists in
                // both places: it carries the latest local status and remote
                // state. Remote rows only fill ids the local volume lost.
                for (const backup of local) byId.set(backup.id, backup)

                return {
                    backups: [...byId.values()].sort(
                        (left, right) =>
                            Date.parse(right.createdAt) -
                            Date.parse(left.createdAt)
                    ),
                    retentionKeep: config.retentionKeep(),
                    destination: destinationStatus,
                }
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

                const metadata = yield* this.readAnyMetadata(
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
                    // The local archive is gone; the off-host copy is the only
                    // remaining source. Never invent an archive if S3 has none.
                    const remote = yield* this.fetchRemoteArchive(metadata)
                    if (remote === null) {
                        return yield* new RuntimeNotFound({
                            reason: `The archive for platform database backup '${input.backupId}' is missing`,
                        })
                    }
                    if (
                        remote.sizeBytes > MAX_PLATFORM_DB_BACKUP_DOWNLOAD_BYTES
                    ) {
                        return yield* new RuntimeInvalid({
                            reason: `Platform database backup '${input.backupId}' is ${String(remote.sizeBytes)} bytes; downloads are limited to ${String(MAX_PLATFORM_DB_BACKUP_DOWNLOAD_BYTES)} bytes`,
                        })
                    }
                    return {
                        backupId: input.backupId,
                        filename: platformDbBackupFilename(metadata),
                        contentType: 'application/octet-stream' as const,
                        content: remote.content,
                        sizeBytes: remote.sizeBytes,
                    }
                }
                if (sizeBytes > MAX_PLATFORM_DB_BACKUP_DOWNLOAD_BYTES) {
                    return yield* new RuntimeInvalid({
                        reason: `Platform database backup '${input.backupId}' is ${String(sizeBytes)} bytes; downloads are limited to ${String(MAX_PLATFORM_DB_BACKUP_DOWNLOAD_BYTES)} bytes`,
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

                const metadata = yield* this.readAnyMetadata(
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

                let sizeBytes = yield* this.statArchive(docker, input.backupId)
                if (sizeBytes === null) {
                    // Restoring a remote-only backup: fetch it, prove its
                    // checksum, then materialise it into the local volume so
                    // pg_restore reads exactly one verified archive.
                    if (metadata.sha256 === null) {
                        return yield* new RuntimeConflict({
                            reason: `Platform database backup '${input.backupId}' has no recorded SHA-256; refusing to restore an unverified remote archive`,
                        })
                    }
                    const remote = yield* this.fetchRemoteArchive(metadata)
                    if (remote === null) {
                        return yield* new RuntimeNotFound({
                            reason: `The archive for platform database backup '${input.backupId}' is missing locally and at the destination`,
                        })
                    }
                    const materialised = yield* this.runOneShot(
                        docker,
                        buildPlatformDbWriteArchiveContainer({
                            backupId: input.backupId,
                            contentBase64: remote.content,
                        })
                    )
                    if (materialised.exitCode !== 0) {
                        return yield* new RuntimeConflict({
                            reason: `The remote archive for platform database backup '${input.backupId}' could not be written locally: ${tail(materialised.output)}`,
                        })
                    }
                    sizeBytes = yield* this.statArchive(docker, input.backupId)
                    if (sizeBytes === null || sizeBytes === 0) {
                        return yield* new RuntimeConflict({
                            reason: `The remote archive for platform database backup '${input.backupId}' produced no usable local file`,
                        })
                    }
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

                const metadata = yield* this.readAnyMetadata(
                    docker,
                    input.backupId
                )
                if (metadata === null) {
                    return yield* new RuntimeNotFound({
                        reason: `Platform database backup '${input.backupId}' was not found`,
                    })
                }

                if (metadata.source === 'local') {
                    const removed = yield* this.runOneShot(
                        docker,
                        buildPlatformDbDeleteContainer(input.backupId)
                    )
                    if (removed.exitCode !== 0) {
                        return yield* new RuntimeConflict({
                            reason: `Platform database backup '${input.backupId}' could not be deleted: ${tail(removed.output)}`,
                        })
                    }
                }
                // A delete removes both copies when both exist. A remote
                // failure is reported because the caller asked for deletion,
                // not recorded as a successful delete.
                yield* this.deleteRemoteBackup(input.backupId).pipe(
                    Effect.catch((cause) =>
                        Effect.logWarning(
                            `Platform database backup '${input.backupId}' was deleted locally but its remote copy could not be removed: ${safeBackupRemoteError(cause)}`
                        )
                    )
                )
                return {
                    success: true,
                    message: `Deleted platform database backup '${input.backupId}' of database '${metadata.database}'${metadata.source === 'remote' ? ' from the off-host destination' : ''}`,
                }
            })
        }

        /**
         * Copy an existing local backup to the destination after the fact. The
         * operator opts in from the row action; a failure leaves the local
         * archive and returns the updated sidecar with `remote.status: failed`.
         */
        copyToDestination(
            input: PlatformDbBackupAccess & { readonly backupId: string }
        ): ReturnType<PlatformDbBackupShape['copyToDestination']> {
            return Effect.gen({ self: this }, function* () {
                yield* this.assertPlatformOperator(input.requesterPlatformRole)
                yield* this.validateBackupId(input.backupId)
                const docker = yield* DockerEngine
                const destination = yield* BackupDestination

                const metadata = yield* this.readLocalMetadata(
                    docker,
                    input.backupId
                )
                if (metadata === null) {
                    return yield* new RuntimeNotFound({
                        reason: `Platform database backup '${input.backupId}' was not found locally`,
                    })
                }
                if (metadata.status !== 'completed') {
                    return yield* new RuntimeConflict({
                        reason: `Platform database backup '${input.backupId}' is ${metadata.status}; there is no archive to copy`,
                    })
                }
                const status = yield* destination.status()
                if (status.misconfigured) {
                    return yield* new RuntimeInvalid({
                        reason:
                            status.reason ??
                            'The backup destination is misconfigured',
                    })
                }
                if (!status.configured) {
                    return yield* new RuntimeInvalid({
                        reason: 'The S3-compatible backup destination is not configured',
                    })
                }

                const backup = yield* this.publishToDestination(
                    docker,
                    metadata
                )
                return {
                    backup,
                    message:
                        backup.remote.status === 'ok'
                            ? `Copied platform database backup '${input.backupId}' to ${backup.remote.destination ?? 'the destination'}`
                            : backup.remote.status === 'unverified'
                              ? `Uploaded platform database backup '${input.backupId}', but it could not be verified: ${backup.remote.error ?? 'the destination did not confirm the checksum'}`
                              : `The copy of platform database backup '${input.backupId}' failed: ${backup.remote.error ?? 'unknown destination error'}`,
                }
            })
        }

        /** One dump, its size/checksum sidecar, then retention. */
        private createWithConnection(
            connection: PlatformDbConnection,
            retentionKeep: number
        ): Effect.Effect<
            PlatformDbBackupMetadata,
            unknown,
            DockerEngine | BackupDestination
        > {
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
                    source: 'local',
                    remote: notConfiguredRemote(),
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

                // The off-host copy is best effort. A failure records a safe
                // `remote.status: 'failed'` (or `unverified`, never a false
                // `ok`) and leaves this successful local backup in place.
                const finalMetadata = yield* this.publishToDestination(
                    docker,
                    metadata
                )

                // Retention is best effort: a pruning failure must not turn a
                // successful backup into a failed one.
                yield* this.prune(docker, retentionKeep).pipe(Effect.ignore)
                return finalMetadata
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

        private readLocalMetadata(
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

        /**
         * A local sidecar wins; when the local copy is gone the remote sidecar
         * is the only honest source. A remote sidecar names a UUID under our
         * own prefix, and its id must match the requested one.
         */
        private readAnyMetadata(
            docker: DockerEngineShape,
            backupId: string
        ): Effect.Effect<
            PlatformDbBackupMetadata | null,
            unknown,
            BackupDestination
        > {
            return Effect.gen({ self: this }, function* () {
                const local = yield* this.readLocalMetadata(docker, backupId)
                if (local !== null) return local
                const destination = yield* BackupDestination
                const status = yield* destination.status()
                if (!status.configured) return null
                const keys = platformDbBackupObjectKeys(backupId)
                const object = yield* destination
                    .download(keys.metadataKey)
                    .pipe(
                        Effect.catch((cause) =>
                            Effect.logWarning(
                                `The remote sidecar for platform database backup '${backupId}' could not be read: ${safeBackupRemoteError(cause)}`
                            ).pipe(Effect.as(null))
                        )
                    )
                if (object === null) return null
                const parsed = parsePlatformDbBackupMetadata(
                    new TextDecoder().decode(object),
                    'remote'
                )
                return parsed !== null && parsed.id === backupId ? parsed : null
            })
        }

        private listLocalBackups(
            docker: DockerEngineShape
        ): Effect.Effect<PlatformDbBackupMetadata[], unknown> {
            return Effect.gen({ self: this }, function* () {
                const listed = yield* this.runOneShot(
                    docker,
                    buildPlatformDbListMetadataContainer()
                )
                if (listed.exitCode !== 0) {
                    return yield* new RuntimeConflict({
                        reason: `The platform backup volume could not be listed: ${tail(listed.output)}`,
                    })
                }
                return parsePlatformDbBackupMetadataLines(listed.output)
            })
        }

        /**
         * Remote-only rows come from sidecars under the platform-db prefix. A
         * list failure is logged and yields no extra rows: it never fabricates
         * a backup and never fails the local list.
         */
        private listRemoteBackups(
            status: BackupDestinationStatus
        ): Effect.Effect<
            PlatformDbBackupMetadata[],
            unknown,
            BackupDestination
        > {
            if (!status.configured) return Effect.succeed([])
            return Effect.gen({ self: this }, function* () {
                const destination = yield* BackupDestination
                const objects = yield* destination
                    .list(platformDbBackupListPrefix())
                    .pipe(
                        Effect.catch((cause) =>
                            Effect.logWarning(
                                `The off-host backup list could not be read: ${safeBackupRemoteError(cause)}`
                            ).pipe(Effect.as([]))
                        )
                    )
                const backups: PlatformDbBackupMetadata[] = []
                for (const object of objects) {
                    if (!object.key.endsWith('.json')) continue
                    const sidecar = yield* destination
                        .download(object.key)
                        .pipe(Effect.catch(() => Effect.succeed(null)))
                    if (sidecar === null) continue
                    const metadata = parsePlatformDbBackupMetadata(
                        new TextDecoder().decode(sidecar),
                        'remote'
                    )
                    if (metadata?.status !== 'completed') {
                        continue
                    }
                    // A sidecar without its object is not a restorable backup;
                    // list it only when the archive is actually present.
                    const archive = yield* destination
                        .head(
                            platformDbBackupObjectKeys(metadata.id).archiveKey
                        )
                        .pipe(Effect.catch(() => Effect.succeed(null)))
                    if (archive === null) continue
                    backups.push(metadata)
                }
                return backups
            })
        }

        /**
         * Upload the archive and its sidecar, then report what the destination
         * confirmed. Any failure is a `failed` remote state on a still-successful
         * local backup; a destination that cannot prove the checksum is
         * `unverified`, never `ok`.
         */
        private publishToDestination(
            docker: DockerEngineShape,
            metadata: PlatformDbBackupMetadata
        ): Effect.Effect<
            PlatformDbBackupMetadata,
            unknown,
            DockerEngine | BackupDestination
        > {
            return Effect.gen({ self: this }, function* () {
                const destination = yield* BackupDestination
                const status = yield* destination.status()
                if (status.misconfigured) {
                    return yield* this.recordRemoteFailure(
                        docker,
                        metadata,
                        status.reason ??
                            'The backup destination is misconfigured'
                    )
                }
                if (!status.configured) {
                    // No S3 configuration: the sidecar already says so.
                    return metadata
                }

                const attempt = Effect.gen({ self: this }, function* () {
                    const downloaded = yield* this.runOneShot(
                        docker,
                        buildPlatformDbDownloadContainer(metadata.id)
                    )
                    if (downloaded.exitCode !== 0) {
                        return yield* new RuntimeConflict({
                            reason: `The local archive could not be read for upload: ${tail(downloaded.output)}`,
                        })
                    }
                    const body = Buffer.from(
                        downloaded.output.replace(/\s+/g, ''),
                        'base64'
                    )
                    if (body.byteLength === 0) {
                        return yield* new RuntimeConflict({
                            reason: 'The local archive produced no upload body',
                        })
                    }
                    const actualSha = yield* Effect.tryPromise({
                        try: () => sha256Hex(body),
                        catch: (cause) =>
                            new RuntimeConflict({
                                reason: `The local archive could not be checksummed for upload: ${safeBackupRemoteError(cause)}`,
                            }),
                    })
                    if (
                        metadata.sha256 !== null &&
                        metadata.sha256 !== actualSha
                    ) {
                        return yield* new RuntimeConflict({
                            reason: 'The local archive does not match the SHA-256 recorded in its sidecar; refusing to upload a corrupt archive',
                        })
                    }
                    const keys = platformDbBackupObjectKeys(metadata.id)
                    const upload = yield* destination.upload({
                        key: keys.archiveKey,
                        body,
                        sha256: actualSha,
                        contentType: 'application/octet-stream',
                        metadata: {
                            'backup-id': metadata.id,
                            'backup-kind': 'platform-db',
                        },
                    })
                    const remote = {
                        status: upload.verification.status,
                        destination: upload.destination,
                        objectKey: upload.objectKey,
                        uploadedAt: upload.uploadedAt,
                        sizeBytes: upload.sizeBytes,
                        etag: upload.etag,
                        error: upload.verification.reason,
                    } as const
                    const updated: PlatformDbBackupMetadata = {
                        ...metadata,
                        sha256: actualSha,
                        remote,
                    }
                    const sidecar = new TextEncoder().encode(
                        JSON.stringify(updated)
                    )
                    const sidecarSha = yield* Effect.tryPromise({
                        try: () => sha256Hex(sidecar),
                        catch: (cause) =>
                            new RuntimeConflict({
                                reason: `The backup sidecar could not be checksummed: ${safeBackupRemoteError(cause)}`,
                            }),
                    })
                    yield* destination.upload({
                        key: keys.metadataKey,
                        body: sidecar,
                        sha256: sidecarSha,
                        contentType: 'application/json',
                        metadata: {
                            'backup-id': metadata.id,
                            'backup-kind': 'platform-db',
                        },
                    })
                    yield* this.writeMetadata(docker, updated)
                    return updated
                })

                return yield* attempt.pipe(
                    Effect.catch((cause) =>
                        this.recordRemoteFailure(
                            docker,
                            metadata,
                            safeBackupRemoteError(cause)
                        )
                    )
                )
            })
        }

        private recordRemoteFailure(
            docker: DockerEngineShape,
            metadata: PlatformDbBackupMetadata,
            reason: string
        ): Effect.Effect<PlatformDbBackupMetadata, unknown, DockerEngine> {
            const failed: PlatformDbBackupMetadata = {
                ...metadata,
                source: 'local',
                remote: {
                    status: 'failed',
                    destination: null,
                    objectKey: null,
                    uploadedAt: null,
                    sizeBytes: null,
                    etag: null,
                    error: reason,
                },
            }
            return this.writeMetadata(docker, failed).pipe(
                Effect.map(() => failed)
            )
        }

        private writeMetadata(
            docker: DockerEngineShape,
            metadata: PlatformDbBackupMetadata
        ): Effect.Effect<boolean, unknown> {
            return Effect.gen({ self: this }, function* () {
                const written = yield* this.runOneShot(
                    docker,
                    buildPlatformDbWriteMetadataContainer({
                        backupId: metadata.id,
                        metadata,
                    })
                )
                if (written.exitCode !== 0) {
                    yield* Effect.logWarning(
                        `The sidecar for platform database backup '${metadata.id}' could not be updated: ${tail(written.output)}`
                    )
                    return false
                }
                return true
            })
        }

        /**
         * Fetch and verify a remote archive as base64. The checksum is the
         * recorded one; a mismatch is a refusal, never a "probably fine".
         */
        private fetchRemoteArchive(
            metadata: PlatformDbBackupMetadata
        ): Effect.Effect<
            { readonly content: string; readonly sizeBytes: number } | null,
            unknown,
            BackupDestination
        > {
            return Effect.gen({ self: this }, function* () {
                const destination = yield* BackupDestination
                const status = yield* destination.status()
                if (!status.configured) return null
                const keys = platformDbBackupObjectKeys(metadata.id)
                const head = yield* destination
                    .head(keys.archiveKey)
                    .pipe(
                        Effect.catch((cause) =>
                            Effect.logWarning(
                                `The remote archive for platform database backup '${metadata.id}' could not be inspected: ${safeBackupRemoteError(cause)}`
                            ).pipe(Effect.as(null))
                        )
                    )
                if (head === null) return null
                if (
                    head.sizeBytes !== null &&
                    head.sizeBytes > MAX_PLATFORM_DB_BACKUP_DOWNLOAD_BYTES
                ) {
                    return yield* new RuntimeInvalid({
                        reason: `The remote archive for platform database backup '${metadata.id}' is ${String(head.sizeBytes)} bytes; it exceeds the ${String(MAX_PLATFORM_DB_BACKUP_DOWNLOAD_BYTES)}-byte transfer limit`,
                    })
                }
                const object = yield* destination
                    .download(keys.archiveKey)
                    .pipe(
                        Effect.catch((cause) =>
                            Effect.fail(
                                new RuntimeConflict({
                                    reason: `The remote archive for platform database backup '${metadata.id}' could not be downloaded: ${safeBackupRemoteError(cause)}`,
                                })
                            )
                        )
                    )
                if (object === null) return null
                if (
                    head.sizeBytes !== null &&
                    head.sizeBytes !== object.byteLength
                ) {
                    return yield* new RuntimeConflict({
                        reason: `The remote archive for platform database backup '${metadata.id}' is ${String(object.byteLength)} bytes but HEAD reported ${String(head.sizeBytes)}`,
                    })
                }
                if (metadata.sha256 !== null) {
                    const actual = yield* Effect.tryPromise({
                        try: () => sha256Hex(object),
                        catch: (cause) =>
                            new RuntimeConflict({
                                reason: `The remote archive could not be checksummed: ${safeBackupRemoteError(cause)}`,
                            }),
                    })
                    if (actual !== metadata.sha256) {
                        return yield* new RuntimeConflict({
                            reason: `The remote archive for platform database backup '${metadata.id}' does not match its recorded SHA-256; refusing to use a corrupt archive`,
                        })
                    }
                }
                return {
                    content: Buffer.from(object).toString('base64'),
                    sizeBytes: object.byteLength,
                }
            })
        }

        private deleteRemoteBackup(
            backupId: string
        ): Effect.Effect<void, unknown, BackupDestination> {
            return Effect.gen({ self: this }, function* () {
                const destination = yield* BackupDestination
                const status = yield* destination.status()
                if (!status.configured) return
                const keys = platformDbBackupObjectKeys(backupId)
                yield* destination.delete(keys.archiveKey).pipe(Effect.ignore)
                yield* destination.delete(keys.metadataKey).pipe(Effect.ignore)
            })
        }

        private prune(
            docker: DockerEngineShape,
            keep: number
        ): Effect.Effect<void, unknown, DockerEngine | BackupDestination> {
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
                    // The id-keyed remote object is removed even if its
                    // sidecar was already gone; a failure is logged, not fatal.
                    yield* this.deleteRemoteBackup(id).pipe(
                        Effect.catch((cause) =>
                            Effect.logWarning(
                                `The remote copy of pruned platform database backup '${id}' could not be deleted: ${safeBackupRemoteError(cause)}`
                            )
                        )
                    )
                }
                yield* this.pruneRemoteOnly(keep).pipe(
                    Effect.catch((cause) =>
                        Effect.logWarning(
                            `Remote platform database backup retention failed: ${safeBackupRemoteError(cause)}`
                        )
                    )
                )
            }).pipe(
                Effect.catchCause((cause) =>
                    Effect.logWarning(
                        `Platform database backup retention failed: ${String(cause)}`
                    )
                )
            )
        }

        /**
         * Retention for copies whose local sidecar is gone. It keeps the newest
         * `keep` completed remote backups and never deletes the newest one.
         */
        private pruneRemoteOnly(
            keep: number
        ): Effect.Effect<void, unknown, BackupDestination> {
            return Effect.gen({ self: this }, function* () {
                const destination = yield* BackupDestination
                const status = yield* destination.status()
                if (!status.configured) return
                const objects = yield* destination.list(
                    platformDbBackupListPrefix()
                )
                const remote: PlatformDbBackupMetadata[] = []
                for (const object of objects) {
                    if (!object.key.endsWith('.json')) continue
                    const sidecar = yield* destination
                        .download(object.key)
                        .pipe(Effect.catch(() => Effect.succeed(null)))
                    if (sidecar === null) continue
                    const metadata = parsePlatformDbBackupMetadata(
                        new TextDecoder().decode(sidecar),
                        'remote'
                    )
                    if (metadata !== null) remote.push(metadata)
                }
                const doomed = planPlatformDbBackupRetention(remote, keep)
                for (const id of doomed) {
                    yield* this.deleteRemoteBackup(id).pipe(Effect.ignore)
                }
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
                source: 'local',
                remote: notConfiguredRemote(),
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
