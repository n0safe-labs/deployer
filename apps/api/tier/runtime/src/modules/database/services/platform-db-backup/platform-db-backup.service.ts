import { randomUUID } from 'node:crypto'

import { Context, Effect, Result } from 'effect'

import type { PlatformRole } from '@deployer/auth'
import { sha256Hex } from '@deployer/capabilities'
import {
    DockerEngine,
    type CreateContainerOptions,
    type DockerEngineShape,
} from '@deployer/docker'
import {
    backupRemoteCopyPresent,
    countBackupCopies,
    notConfiguredRemote,
    type BackupCopyCounts,
    type BackupCopySource,
    type BackupDestinationStatus,
    type BackupDrillResult,
    type BackupEncryptionStatus,
    type BackupRemoteState,
} from '@deployer/runtime-contracts'

import {
    platformDbBackupObjectKeys,
    platformDbBackupListPrefix,
    safeBackupRemoteError,
} from '../../../../core/backup/backup-destination/backup-destination.rules'
import {
    BackupDestination,
    type BackupDestinationKind,
    type BackupDestinationShape,
} from '../../../../core/backup/backup-destination/backup-destination.service'
import { sha256HexOf } from '../../../../core/backup/backup-encryption/backup-encryption.rules'
import { BackupEncryption } from '../../../../core/backup/backup-encryption/backup-encryption.service'
import {
    RuntimeConflict,
    RuntimeForbidden,
    RuntimeInvalid,
    RuntimeNotFound,
} from '../../../../core/runtime.errors'
import { PlatformDbBackupConfigPort } from '../../platform-db-backup/platform-db-backup.ports'
import {
    assertSafePlatformDbBackupId,
    buildPlatformDbArchiveWriterContainer,
    buildPlatformDbDeleteContainer,
    buildPlatformDbDownloadContainer,
    buildPlatformDbDrillCreateContainer,
    buildPlatformDbDrillDropContainer,
    buildPlatformDbDrillRestoreContainer,
    buildPlatformDbDrillVerifyContainer,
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
    parsePlatformDbDrillTableCount,
    parseSha256,
    parseSizeBytes,
    planPlatformDbBackupRetention,
    platformDbBackupFilename,
    platformDbBackupScratchVolume,
    platformDbRestoreDrillDatabase,
    PLATFORM_DB_BACKUP_VOLUME,
    safePlatformDbBackupError,
    unencryptedPlatformDbBackup,
    type PlatformDbBackupMetadata,
    type PlatformDbConnection,
} from '../../platform-db-backup/platform-db-backup.rules'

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
    /** The optional replica's independent configured/healthy state. */
    readonly secondaryDestination: BackupDestinationStatus
    /** Local-only, primary-only, secondary-only and dual-copy counts. */
    readonly copyCounts: BackupCopyCounts
    /** Whether NEW archives are encrypted; existing rows carry their own state. */
    readonly encryption: BackupEncryptionStatus
}

export type PlatformDbBackupDownloadResult = {
    readonly backupId: string
    readonly filename: string
    readonly contentType: 'application/octet-stream'
    /** Base64-encoded custom-format dump, bounded by the runtime. */
    readonly content: string
    readonly sizeBytes: number
    /** Where the bytes were read from: local volume, primary or secondary S3. */
    readonly source: BackupCopySource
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
    /** Where the archive was read from (local, primary or secondary S3). */
    readonly source: BackupCopySource
    readonly message: string
}

export type PlatformDbBackupCopyResult = {
    readonly backup: PlatformDbBackupMetadata
    readonly message: string
}

export type PlatformDbBackupDrillOutcome = {
    readonly backup: PlatformDbBackupMetadata
    readonly drill: BackupDrillResult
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
        | DockerEngine
        | PlatformDbBackupConfigPort
        | BackupDestination
        | BackupEncryption
    >
    /** Run `pg_dump` against the configured global database. */
    readonly createBackup: (
        input: PlatformDbBackupAccess
    ) => Effect.Effect<
        PlatformDbBackupMetadata,
        unknown,
        | DockerEngine
        | PlatformDbBackupConfigPort
        | BackupDestination
        | BackupEncryption
    >
    /** Same dump without a caller-role check: the scheduler owns the trigger. */
    readonly createScheduledBackup: () => Effect.Effect<
        PlatformDbBackupMetadata,
        unknown,
        | DockerEngine
        | PlatformDbBackupConfigPort
        | BackupDestination
        | BackupEncryption
    >
    /** The archive as base64, for the console's download. */
    readonly downloadBackup: (
        input: PlatformDbBackupAccess & { readonly backupId: string }
    ) => Effect.Effect<
        PlatformDbBackupDownloadResult,
        unknown,
        | DockerEngine
        | PlatformDbBackupConfigPort
        | BackupDestination
        | BackupEncryption
    >
    /** Overwrite the platform database from an archive; refuses without `confirm: true`. */
    readonly restoreBackup: (
        input: PlatformDbBackupRestoreInput
    ) => Effect.Effect<
        PlatformDbBackupRestoreResult,
        unknown,
        | DockerEngine
        | PlatformDbBackupConfigPort
        | BackupDestination
        | BackupEncryption
    >
    readonly deleteBackup: (
        input: PlatformDbBackupAccess & { readonly backupId: string }
    ) => Effect.Effect<
        { readonly success: boolean; readonly message: string },
        unknown,
        | DockerEngine
        | PlatformDbBackupConfigPort
        | BackupDestination
        | BackupEncryption
    >
    /** Copy a local-only archive to the configured destination (the later opt-in). */
    readonly copyToDestination: (
        input: PlatformDbBackupAccess & { readonly backupId: string }
    ) => Effect.Effect<
        PlatformDbBackupCopyResult,
        unknown,
        | DockerEngine
        | PlatformDbBackupConfigPort
        | BackupDestination
        | BackupEncryption
    >
    /**
     * Restore into a generated scratch database, verify a table count and drop
     * it again. Never opens the live platform database.
     */
    readonly drillBackup: (
        input: PlatformDbBackupAccess & { readonly backupId: string }
    ) => Effect.Effect<
        PlatformDbBackupDrillOutcome,
        unknown,
        | DockerEngine
        | PlatformDbBackupConfigPort
        | BackupDestination
        | BackupEncryption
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
                const encryption = yield* BackupEncryption
                const destinationStatus = yield* destination.status()
                const secondaryStatus = yield* destination.secondaryStatus()
                const encryptionStatus = yield* encryption.status()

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
                const primaryRemote = yield* this.listRemoteBackups(
                    destinationStatus,
                    'primary'
                )
                const secondaryRemote = yield* this.listRemoteBackups(
                    secondaryStatus,
                    'secondary'
                )
                const byId = new Map<string, PlatformDbBackupMetadata>()
                // Least authoritative first: secondary, then primary, then the
                // local sidecar. A local sidecar is the authority for an id
                // that exists in more than one place.
                for (const backup of secondaryRemote)
                    byId.set(backup.id, backup)
                for (const backup of primaryRemote) byId.set(backup.id, backup)
                for (const backup of local) byId.set(backup.id, backup)

                const backups = [...byId.values()].sort(
                    (left, right) =>
                        Date.parse(right.createdAt) - Date.parse(left.createdAt)
                )

                return {
                    backups,
                    retentionKeep: config.retentionKeep(),
                    destination: destinationStatus,
                    secondaryDestination: secondaryStatus,
                    copyCounts: countBackupCopies(backups, {
                        primary: new Set(primaryRemote.map((row) => row.id)),
                        secondary: new Set(
                            secondaryRemote.map((row) => row.id)
                        ),
                    }),
                    encryption: encryptionStatus,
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

                let ciphertext: Buffer | null
                let source: BackupCopySource = 'local'
                const sizeBytes = yield* this.statArchive(
                    docker,
                    input.backupId
                )
                if (sizeBytes === null) {
                    // The local archive is gone; the off-host copies are the
                    // only remaining sources. Prefer the primary, then the
                    // optional secondary; both are checksum-verified.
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
                    ciphertext = Buffer.from(remote.content, 'base64')
                    source = remote.source
                } else {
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
                    ciphertext = Buffer.from(content, 'base64')
                }

                const encryption = yield* BackupEncryption
                const plaintext = yield* encryption
                    .decrypt(
                        {
                            state: metadata.encryption,
                            nonceBase64: metadata.encryption.nonceBase64,
                            tagBase64: metadata.encryption.tagBase64,
                            plaintextSha256:
                                metadata.encryption.plaintextSha256,
                        },
                        ciphertext
                    )
                    .pipe(
                        Effect.mapError(
                            (error) =>
                                new RuntimeConflict({ reason: error.reason })
                        )
                    )
                if (
                    plaintext.byteLength > MAX_PLATFORM_DB_BACKUP_DOWNLOAD_BYTES
                ) {
                    return yield* new RuntimeInvalid({
                        reason: `The decrypted platform database backup '${input.backupId}' is ${String(plaintext.byteLength)} bytes; downloads are limited to ${String(MAX_PLATFORM_DB_BACKUP_DOWNLOAD_BYTES)} bytes`,
                    })
                }

                return {
                    backupId: input.backupId,
                    filename: platformDbBackupFilename(metadata),
                    contentType: 'application/octet-stream' as const,
                    content: Buffer.from(plaintext).toString('base64'),
                    sizeBytes: plaintext.byteLength,
                    source,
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

                let source: BackupCopySource = 'local'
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
                    source = remote.source
                    const materialised = yield* this.writeArchiveToVolume(
                        docker,
                        {
                            backupId: input.backupId,
                            contentBase64: remote.content,
                        }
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
                const encryption = yield* BackupEncryption

                let archiveVolume = PLATFORM_DB_BACKUP_VOLUME
                let scratchVolume: string | null = null
                if (
                    metadata.encryption.status === 'encrypted' ||
                    metadata.encryption.nonceBase64 !== null
                ) {
                    const downloaded = yield* this.runOneShot(
                        docker,
                        buildPlatformDbDownloadContainer(input.backupId)
                    )
                    if (downloaded.exitCode !== 0) {
                        return yield* new RuntimeConflict({
                            reason: `The encrypted archive for platform database backup '${input.backupId}' could not be read: ${tail(downloaded.output)}`,
                        })
                    }
                    const ciphertext = Buffer.from(
                        downloaded.output.replace(/\s+/g, ''),
                        'base64'
                    )
                    const plaintext = yield* encryption
                        .decrypt(
                            {
                                state: metadata.encryption,
                                nonceBase64: metadata.encryption.nonceBase64,
                                tagBase64: metadata.encryption.tagBase64,
                                plaintextSha256:
                                    metadata.encryption.plaintextSha256,
                            },
                            ciphertext
                        )
                        .pipe(
                            Effect.mapError(
                                (error) =>
                                    new RuntimeConflict({
                                        reason: error.reason,
                                    })
                            )
                        )
                    scratchVolume = platformDbBackupScratchVolume(
                        randomUUID().replaceAll('-', '').slice(0, 16)
                    )
                    yield* this.ensureScratchVolume(docker, scratchVolume)
                    const materialised = yield* this.writeArchiveToVolume(
                        docker,
                        {
                            backupId: input.backupId,
                            contentBase64:
                                Buffer.from(plaintext).toString('base64'),
                            archiveVolume: scratchVolume,
                        }
                    )
                    if (materialised.exitCode !== 0) {
                        yield* docker.volumes
                            .remove(scratchVolume)
                            .pipe(Effect.ignore)
                        return yield* new RuntimeConflict({
                            reason: `The decrypted archive for platform database backup '${input.backupId}' could not be prepared for restore: ${tail(materialised.output)}`,
                        })
                    }
                    const stagedSize = yield* this.statArchive(
                        docker,
                        input.backupId,
                        scratchVolume
                    )
                    if (
                        stagedSize === null ||
                        stagedSize !== plaintext.byteLength
                    ) {
                        yield* docker.volumes
                            .remove(scratchVolume)
                            .pipe(Effect.ignore)
                        return yield* new RuntimeConflict({
                            reason: `The decrypted archive for platform database backup '${input.backupId}' was staged with the wrong size; refusing to restore`,
                        })
                    }
                    archiveVolume = scratchVolume
                }

                return yield* Effect.gen({ self: this }, function* () {
                    const restored = yield* this.runOneShot(
                        docker,
                        buildPlatformDbRestoreContainer({
                            backupId: input.backupId,
                            connection,
                            archiveVolume,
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
                        source,
                        message: `Restored platform database backup '${input.backupId}' into database '${metadata.database}'. The platform database was overwritten; restart services that report a broken connection.`,
                    }
                }).pipe(
                    Effect.ensuring(
                        scratchVolume === null
                            ? Effect.void
                            : docker.volumes
                                  .remove(scratchVolume)
                                  .pipe(Effect.ignore)
                    )
                )
            })
        }

        /**
         * Manual restore drill. A real archive is restored into a generated
         * scratch database on the same server; the live database is never
         * opened (admin commands use the `postgres` maintenance database, and
         * restore/verify name only the scratch database). The scratch database
         * and scratch archive volume are dropped/removed in `ensuring`.
         */
        drillBackup(
            input: PlatformDbBackupAccess & { readonly backupId: string }
        ): ReturnType<PlatformDbBackupShape['drillBackup']> {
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
                        reason: `Platform database backup '${input.backupId}' is ${metadata.status}; it cannot be drilled`,
                    })
                }
                if (metadata.sha256 === null) {
                    return yield* new RuntimeConflict({
                        reason: `Platform database backup '${input.backupId}' has no recorded SHA-256; refusing to drill an unverified archive`,
                    })
                }

                const config = yield* PlatformDbBackupConfigPort
                const connection = yield* config.connection()
                const encryption = yield* BackupEncryption
                const token = randomUUID().replaceAll('-', '').slice(0, 16)
                const drillDatabase = platformDbRestoreDrillDatabase(token)
                const scratchVolume = platformDbBackupScratchVolume(token)
                const startedAt = new Date().toISOString()
                const startedMs = Date.now()

                const attempt = Effect.gen({ self: this }, function* () {
                    const ciphertext = yield* this.readCiphertext(
                        docker,
                        metadata
                    )
                    if (sha256HexOf(ciphertext) !== metadata.sha256) {
                        return yield* new RuntimeConflict({
                            reason: `The archive for platform database backup '${input.backupId}' does not match its recorded SHA-256; refusing to drill a corrupt archive`,
                        })
                    }
                    const plaintext = yield* encryption
                        .decrypt(
                            {
                                state: metadata.encryption,
                                nonceBase64: metadata.encryption.nonceBase64,
                                tagBase64: metadata.encryption.tagBase64,
                                plaintextSha256:
                                    metadata.encryption.plaintextSha256,
                            },
                            ciphertext
                        )
                        .pipe(
                            Effect.mapError(
                                (error) =>
                                    new RuntimeConflict({
                                        reason: error.reason,
                                    })
                            )
                        )

                    yield* this.ensureScratchVolume(docker, scratchVolume)
                    const staged = yield* this.writeArchiveToVolume(docker, {
                        backupId: input.backupId,
                        contentBase64:
                            Buffer.from(plaintext).toString('base64'),
                        archiveVolume: scratchVolume,
                    })
                    if (staged.exitCode !== 0) {
                        return yield* new RuntimeConflict({
                            reason: `The decrypted archive could not be staged for the drill: ${tail(staged.output)}`,
                        })
                    }

                    const created = yield* this.runOneShot(
                        docker,
                        buildPlatformDbDrillCreateContainer({
                            connection,
                            drillDatabase,
                        })
                    )
                    if (created.exitCode !== 0) {
                        return yield* new RuntimeConflict({
                            reason: `The drill could not create scratch database '${drillDatabase}': ${safePlatformDbBackupError(created.output, connection.password)}`,
                        })
                    }

                    const restored = yield* this.runOneShot(
                        docker,
                        buildPlatformDbDrillRestoreContainer({
                            backupId: input.backupId,
                            connection,
                            drillDatabase,
                            archiveVolume: scratchVolume,
                        })
                    )
                    if (restored.exitCode !== 0) {
                        return yield* new RuntimeConflict({
                            reason: `The drill restore into '${drillDatabase}' failed: ${safePlatformDbBackupError(restored.output, connection.password)}`,
                        })
                    }

                    const verified = yield* this.runOneShot(
                        docker,
                        buildPlatformDbDrillVerifyContainer({
                            connection,
                            drillDatabase,
                        })
                    )
                    const tableCount = parsePlatformDbDrillTableCount(
                        verified.output
                    )
                    if (verified.exitCode !== 0 || tableCount === null) {
                        return yield* new RuntimeConflict({
                            reason: `The drill sanity query failed in '${drillDatabase}': ${safePlatformDbBackupError(verified.output, connection.password)}`,
                        })
                    }
                    return tableCount
                }).pipe(
                    Effect.ensuring(
                        Effect.gen({ self: this }, function* () {
                            yield* this.runOneShot(
                                docker,
                                buildPlatformDbDrillDropContainer({
                                    connection,
                                    drillDatabase,
                                })
                            ).pipe(Effect.ignore)
                            yield* docker.volumes
                                .remove(scratchVolume)
                                .pipe(Effect.ignore)
                        })
                    )
                )

                const outcome = yield* attempt.pipe(Effect.result)
                const tableCount = Result.isSuccess(outcome)
                    ? outcome.success
                    : null
                const failureReason = Result.isFailure(outcome)
                    ? safeDrillFailure(outcome.failure)
                    : null
                const finishedAt = new Date().toISOString()
                const drill: BackupDrillResult = {
                    status: failureReason === null ? 'passed' : 'failed',
                    kind: 'database',
                    startedAt,
                    finishedAt,
                    durationMs: Math.max(0, Date.now() - startedMs),
                    scratchName: drillDatabase,
                    tableCount,
                    fileCount: null,
                    message:
                        failureReason === null
                            ? `Restore drill passed: restored into scratch database '${drillDatabase}' (${String(tableCount ?? 0)} public tables) and dropped it again. The live platform database was not touched.`
                            : `Restore drill failed: ${failureReason}`,
                }
                const updated = yield* this.recordDrill(docker, metadata, drill)
                if (failureReason !== null) {
                    return yield* new RuntimeConflict({
                        reason: drill.message,
                    })
                }
                return {
                    backup: updated,
                    drill,
                    message: drill.message,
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
                const primary = yield* destination.status()
                const secondary = yield* destination.secondaryStatus()
                const configuredKinds = [
                    ...(primary.configured ? (['primary'] as const) : []),
                    ...(secondary.configured ? (['secondary'] as const) : []),
                ]
                if (configuredKinds.length === 0) {
                    const reasons = [
                        primary.misconfigured ? primary.reason : null,
                        secondary.misconfigured ? secondary.reason : null,
                    ].filter((reason): reason is string => reason !== null)
                    return yield* new RuntimeInvalid({
                        reason:
                            reasons.length > 0
                                ? reasons.join('; ')
                                : 'The S3-compatible backup destination is not configured',
                    })
                }

                // Fill only the missing copy when a replica is part of the
                // configuration. With an empty secondary, keep the original
                // primary-only copy path exactly as it was.
                const legacyPrimaryOnly =
                    !secondary.configured && !secondary.misconfigured
                const backup = yield* this.publishToDestination(
                    docker,
                    metadata,
                    !legacyPrimaryOnly
                )
                if (legacyPrimaryOnly) {
                    return {
                        backup,
                        message:
                            backup.remote.status === 'ok'
                                ? `Copied platform database backup '${input.backupId}' to ${backup.remote.destination ?? 'the destination'}`
                                : backup.remote.status === 'unverified'
                                  ? `Uploaded platform database backup '${input.backupId}', but it could not be verified: ${backup.remote.error ?? 'the destination did not confirm the checksum'}`
                                  : `The copy of platform database backup '${input.backupId}' failed: ${backup.remote.error ?? 'unknown destination error'}`,
                    }
                }
                return {
                    backup,
                    message: destinationCopyMessage(
                        'platform database backup',
                        input.backupId,
                        backup
                    ),
                }
            })
        }

        /**
         * One dump, its size/checksum sidecar, then retention.
         *
         * The dump goes to a generated SCRATCH volume, never the backup volume.
         * The runtime reads that plaintext, encrypts it with AES-256-GCM when a
         * key is configured, and only the ciphertext is written to
         * `deployer-db-backups`. The scratch volume is removed in `ensuring`.
         */
        private createWithConnection(
            connection: PlatformDbConnection,
            retentionKeep: number
        ): Effect.Effect<
            PlatformDbBackupMetadata,
            unknown,
            DockerEngine | BackupDestination | BackupEncryption
        > {
            return Effect.gen({ self: this }, function* () {
                const docker = yield* DockerEngine
                const encryption = yield* BackupEncryption
                const resolution = yield* encryption.resolution()
                if (resolution.kind === 'misconfigured') {
                    // A configured-but-invalid key is not a reason to write
                    // plaintext: refuse before the dump starts.
                    return yield* new RuntimeInvalid({
                        reason: `${resolution.reason}; refusing to create an unencrypted backup`,
                    })
                }

                yield* this.ensureBackupVolume(docker)

                const id = randomUUID()
                const createdAt = new Date().toISOString()
                const scratchVolume = platformDbBackupScratchVolume(
                    randomUUID().replaceAll('-', '').slice(0, 16)
                )

                const fail = (error: string) =>
                    Effect.gen({ self: this }, function* () {
                        yield* this.deleteArtifacts(docker, id)
                        yield* this.writeFailedMetadata(docker, {
                            id,
                            createdAt,
                            database: connection.database,
                            error,
                        })
                        return yield* new RuntimeConflict({ reason: error })
                    })

                return yield* Effect.gen({ self: this }, function* () {
                    yield* this.ensureScratchVolume(docker, scratchVolume)
                    const dumped = yield* this.runOneShot(
                        docker,
                        buildPlatformDbDumpContainer({
                            backupId: id,
                            connection,
                            archiveVolume: scratchVolume,
                        })
                    )
                    if (dumped.exitCode !== 0) {
                        return yield* fail(
                            `Dumping platform database '${connection.database}' failed: ${safePlatformDbBackupError(dumped.output, connection.password)}`
                        )
                    }

                    const plaintextSize = yield* this.statArchive(
                        docker,
                        id,
                        scratchVolume
                    )
                    if (plaintextSize === null || plaintextSize === 0) {
                        return yield* fail(
                            `Dumping platform database '${connection.database}' produced no usable archive`
                        )
                    }
                    const plaintextSha = yield* this.sha256Archive(
                        docker,
                        id,
                        scratchVolume
                    )
                    if (plaintextSha === null) {
                        return yield* fail(
                            `Dumping platform database '${connection.database}' produced an archive with no readable checksum`
                        )
                    }

                    const downloaded = yield* this.runOneShot(
                        docker,
                        buildPlatformDbDownloadContainer(id, scratchVolume)
                    )
                    if (downloaded.exitCode !== 0) {
                        return yield* fail(
                            `The platform database dump could not be read for encryption: ${tail(downloaded.output)}`
                        )
                    }
                    const plaintext = Buffer.from(
                        downloaded.output.replace(/\s+/g, ''),
                        'base64'
                    )
                    if (plaintext.byteLength !== plaintextSize) {
                        return yield* fail(
                            'The platform database dump changed size while it was read; refusing to store it'
                        )
                    }
                    if (sha256HexOf(plaintext) !== plaintextSha) {
                        return yield* fail(
                            'The platform database dump did not match its computed SHA-256; refusing to store it'
                        )
                    }

                    const encrypted =
                        resolution.kind === 'configured'
                            ? yield* encryption.encrypt(plaintext).pipe(
                                  Effect.mapError(
                                      (error) =>
                                          new RuntimeConflict({
                                              reason: error.reason,
                                          })
                                  )
                              )
                            : null
                    const ciphertext = encrypted?.ciphertext ?? plaintext
                    const metadataEncryption =
                        encrypted === null
                            ? unencryptedPlatformDbBackup()
                            : {
                                  ...encrypted.state,
                                  nonceBase64: encrypted.nonceBase64,
                                  tagBase64: encrypted.tagBase64,
                                  plaintextSizeBytes:
                                      encrypted.plaintextSizeBytes,
                                  plaintextSha256: encrypted.plaintextSha256,
                              }
                    const sha256 =
                        encrypted === null
                            ? plaintextSha
                            : sha256HexOf(encrypted.ciphertext)

                    const written = yield* this.writeArchiveToVolume(docker, {
                        backupId: id,
                        contentBase64: ciphertext.toString('base64'),
                    })
                    if (written.exitCode !== 0) {
                        return yield* fail(
                            `The platform database dump could not be written to the backup volume: ${tail(written.output)}`
                        )
                    }

                    // Read the stored bytes back: the sidecar must describe
                    // exactly what is at rest, not what was in memory.
                    const sizeBytes = yield* this.statArchive(docker, id)
                    if (
                        sizeBytes === null ||
                        sizeBytes !== ciphertext.byteLength
                    ) {
                        return yield* fail(
                            'The platform database archive was written but its stored size is wrong'
                        )
                    }
                    const storedSha = yield* this.sha256Archive(docker, id)
                    if (storedSha === null || storedSha !== sha256) {
                        return yield* fail(
                            'The platform database archive was written but its stored SHA-256 is wrong'
                        )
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
                        encryption: metadataEncryption,
                        lastDrill: null,
                        drills: [],
                        source: 'local',
                        sourceDestination: null,
                        remote: notConfiguredRemote(),
                        secondary: notConfiguredRemote(),
                    }
                    const sidecar = yield* this.runOneShot(
                        docker,
                        buildPlatformDbWriteMetadataContainer({
                            backupId: id,
                            metadata,
                        })
                    )
                    if (sidecar.exitCode !== 0) {
                        return yield* fail(
                            `The platform database dump was written but its metadata could not be recorded: ${tail(sidecar.output)}`
                        )
                    }

                    // The off-host copy is best effort. A failure records a
                    // safe `remote.status: 'failed'` (or `unverified`, never a
                    // false `ok`) and leaves this successful local backup.
                    const finalMetadata = yield* this.publishToDestination(
                        docker,
                        metadata
                    )
                    yield* this.prune(docker, retentionKeep).pipe(Effect.ignore)
                    return finalMetadata
                }).pipe(
                    Effect.ensuring(
                        docker.volumes.remove(scratchVolume).pipe(Effect.ignore)
                    )
                )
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

        /** A throwaway volume for plaintext; removed in the caller's `ensuring`. */
        private ensureScratchVolume(
            docker: DockerEngineShape,
            scratchVolume: string
        ): Effect.Effect<void, RuntimeConflict> {
            return Effect.gen(function* () {
                yield* docker.volumes.ensure(scratchVolume)
                yield* docker.volumes.inspect(scratchVolume)
            }).pipe(
                Effect.mapError(
                    (cause) =>
                        new RuntimeConflict({
                            reason: `The backup scratch volume '${scratchVolume}' could not be prepared: ${reasonOf(cause)}`,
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
                const primary = yield* destination.status()
                if (primary.configured) {
                    const remote = yield* this.readRemoteMetadata(
                        backupId,
                        'primary'
                    )
                    if (remote !== null) return remote
                }
                const secondary = yield* destination.secondaryStatus()
                if (secondary.configured) {
                    return yield* this.readRemoteMetadata(backupId, 'secondary')
                }
                return null
            })
        }

        private readRemoteMetadata(
            backupId: string,
            kind: BackupDestinationKind
        ): Effect.Effect<
            PlatformDbBackupMetadata | null,
            unknown,
            BackupDestination
        > {
            return Effect.gen({ self: this }, function* () {
                const destination = yield* BackupDestination
                const keys = platformDbBackupObjectKeys(backupId)
                const object = yield* destination
                    .download(keys.metadataKey, kind)
                    .pipe(
                        Effect.catch((cause) =>
                            Effect.logWarning(
                                `The ${kind} sidecar for platform database backup '${backupId}' could not be read: ${safeBackupRemoteError(cause)}`
                            ).pipe(Effect.as(null))
                        )
                    )
                if (object === null) return null
                const parsed = parsePlatformDbBackupMetadata(
                    new TextDecoder().decode(object),
                    'remote'
                )
                return parsed !== null && parsed.id === backupId
                    ? { ...parsed, sourceDestination: kind }
                    : null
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
         * Remote-only rows come from sidecars under the platform-db prefix.
         * A list failure is logged and yields no extra rows: it never fabricates
         * a backup and never fails the local list.
         */
        private listRemoteBackups(
            status: BackupDestinationStatus,
            kind: BackupDestinationKind
        ): Effect.Effect<
            PlatformDbBackupMetadata[],
            unknown,
            BackupDestination
        > {
            if (!status.configured) return Effect.succeed([])
            return Effect.gen({ self: this }, function* () {
                const destination = yield* BackupDestination
                const objects = yield* destination
                    .list(platformDbBackupListPrefix(), kind)
                    .pipe(
                        Effect.catch((cause) =>
                            Effect.logWarning(
                                `The ${kind} off-host backup list could not be read: ${safeBackupRemoteError(cause)}`
                            ).pipe(Effect.as([]))
                        )
                    )
                const backups: PlatformDbBackupMetadata[] = []
                for (const object of objects) {
                    if (!object.key.endsWith('.json')) continue
                    const sidecar = yield* destination
                        .download(object.key, kind)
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
                            platformDbBackupObjectKeys(metadata.id).archiveKey,
                            kind
                        )
                        .pipe(Effect.catch(() => Effect.succeed(null)))
                    if (archive === null) continue
                    backups.push({
                        ...metadata,
                        sourceDestination: kind,
                    })
                }
                return backups
            })
        }

        /**
         * Upload the archive and its sidecar to the primary and the optional
         * secondary independently. Any failure is a `failed` copy state on a
         * still-successful local backup; a destination that cannot prove the
         * checksum is `unverified`, never `ok`. One destination failing never
         * deletes the local archive or rolls back the other copy.
         *
         * `onlyMissing` is the copy action: it uploads only a destination whose
         * copy is absent/failed and leaves an already-present copy untouched.
         */
        private publishToDestination(
            docker: DockerEngineShape,
            metadata: PlatformDbBackupMetadata,
            onlyMissing = false
        ): Effect.Effect<
            PlatformDbBackupMetadata,
            unknown,
            DockerEngine | BackupDestination
        > {
            return Effect.gen({ self: this }, function* () {
                const destination = yield* BackupDestination
                const plans: readonly {
                    readonly kind: BackupDestinationKind
                    readonly status: BackupDestinationStatus
                }[] = [
                    {
                        kind: 'primary',
                        status: yield* destination.status(),
                    },
                    {
                        kind: 'secondary',
                        status: yield* destination.secondaryStatus(),
                    },
                ]

                let updated = metadata
                for (const plan of plans) {
                    if (
                        plan.status.misconfigured &&
                        !(
                            onlyMissing &&
                            backupRemoteCopyPresent(
                                copyStateOf(updated, plan.kind)
                            )
                        )
                    ) {
                        updated = withCopyState(
                            updated,
                            plan.kind,
                            failedRemoteState(
                                plan.status.reason ??
                                    `The ${plan.kind} backup destination is misconfigured`
                            )
                        )
                    }
                }

                const targets = plans.filter(
                    (plan) =>
                        plan.status.configured &&
                        !(
                            onlyMissing &&
                            backupRemoteCopyPresent(
                                copyStateOf(updated, plan.kind)
                            )
                        )
                )
                if (targets.length === 0) {
                    if (updated !== metadata) {
                        yield* this.writeMetadata(docker, updated)
                    }
                    return updated
                }

                const read = yield* this.readLocalArchiveForUpload(
                    docker,
                    metadata
                ).pipe(Effect.result)
                if (Result.isFailure(read)) {
                    const reason = safeRemoteReasonOf(read.failure)
                    for (const target of targets) {
                        updated = withCopyState(
                            updated,
                            target.kind,
                            failedRemoteState(reason)
                        )
                    }
                    yield* this.writeMetadata(docker, updated)
                    return updated
                }
                const { body, sha256 } = read.success
                updated = { ...updated, sha256 }

                for (const target of targets) {
                    const outcome = yield* destination
                        .upload(
                            {
                                key: platformDbBackupObjectKeys(metadata.id)
                                    .archiveKey,
                                body,
                                sha256,
                                contentType: 'application/octet-stream',
                                metadata: {
                                    'backup-id': metadata.id,
                                    'backup-kind': 'platform-db',
                                },
                            },
                            target.kind
                        )
                        .pipe(Effect.result)
                    updated = withCopyState(
                        updated,
                        target.kind,
                        Result.isSuccess(outcome)
                            ? {
                                  status: outcome.success.verification.status,
                                  destination: outcome.success.destination,
                                  objectKey: outcome.success.objectKey,
                                  uploadedAt: outcome.success.uploadedAt,
                                  sizeBytes: outcome.success.sizeBytes,
                                  etag: outcome.success.etag,
                                  error: outcome.success.verification.reason,
                              }
                            : failedRemoteState(
                                  safeRemoteReasonOf(outcome.failure)
                              )
                    )
                }

                // The sidecar is what makes a remote copy discoverable after
                // the local volume is lost. Upload it to each destination that
                // accepted the archive; a sidecar failure marks that copy
                // failed without touching the other copy or the local file.
                for (const target of targets) {
                    if (
                        !backupRemoteCopyPresent(
                            copyStateOf(updated, target.kind)
                        )
                    ) {
                        continue
                    }
                    const sidecar = yield* this.uploadRemoteSidecar(
                        destination,
                        updated,
                        target.kind
                    ).pipe(Effect.result)
                    if (Result.isFailure(sidecar)) {
                        updated = withCopyState(
                            updated,
                            target.kind,
                            failedRemoteState(
                                safeRemoteReasonOf(sidecar.failure)
                            )
                        )
                    }
                }

                yield* this.writeMetadata(docker, updated)
                return updated
            })
        }

        private readLocalArchiveForUpload(
            docker: DockerEngineShape,
            metadata: PlatformDbBackupMetadata
        ): Effect.Effect<
            { readonly body: Buffer; readonly sha256: string },
            unknown
        > {
            return Effect.gen({ self: this }, function* () {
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
                const sha256 = yield* Effect.tryPromise({
                    try: async (signal) => {
                        signal.throwIfAborted()
                        const hash = await sha256Hex(body)
                        signal.throwIfAborted()
                        return hash
                    },
                    catch: (cause) =>
                        new RuntimeConflict({
                            reason: `The local archive could not be checksummed for upload: ${safeBackupRemoteError(cause)}`,
                        }),
                })
                if (metadata.sha256 !== null && metadata.sha256 !== sha256) {
                    return yield* new RuntimeConflict({
                        reason: 'The local archive does not match the SHA-256 recorded in its sidecar; refusing to upload a corrupt archive',
                    })
                }
                return { body, sha256 }
            })
        }

        private uploadRemoteSidecar(
            destination: BackupDestinationShape,
            metadata: PlatformDbBackupMetadata,
            kind: BackupDestinationKind
        ): Effect.Effect<void, unknown, BackupDestination> {
            return Effect.gen({ self: this }, function* () {
                const sidecar = new TextEncoder().encode(
                    JSON.stringify(metadata)
                )
                const sha256 = yield* Effect.tryPromise({
                    try: async (signal) => {
                        signal.throwIfAborted()
                        const hash = await sha256Hex(sidecar)
                        signal.throwIfAborted()
                        return hash
                    },
                    catch: (cause) =>
                        new RuntimeConflict({
                            reason: `The backup sidecar could not be checksummed: ${safeBackupRemoteError(cause)}`,
                        }),
                })
                yield* destination.upload(
                    {
                        key: platformDbBackupObjectKeys(metadata.id)
                            .metadataKey,
                        body: sidecar,
                        sha256,
                        contentType: 'application/json',
                        metadata: {
                            'backup-id': metadata.id,
                            'backup-kind': 'platform-db',
                        },
                    },
                    kind
                )
            })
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
         * Fetch and verify a remote archive as base64. Copies are tried in the
         * documented order — local caller first, then primary, then secondary.
         * The checksum is the recorded one; a mismatch is a refusal, never a
         * "probably fine". A corrupt primary is skipped only when the other
         * destination has a verified copy.
         */
        private fetchRemoteArchive(
            metadata: PlatformDbBackupMetadata
        ): Effect.Effect<
            {
                readonly content: string
                readonly sizeBytes: number
                readonly source: 'primary' | 'secondary'
            } | null,
            unknown,
            BackupDestination
        > {
            return Effect.gen({ self: this }, function* () {
                const destination = yield* BackupDestination
                const primary = yield* destination.status()
                const secondary = yield* destination.secondaryStatus()
                const kinds: BackupDestinationKind[] = []
                if (primary.configured) kinds.push('primary')
                if (secondary.configured) kinds.push('secondary')
                if (kinds.length === 0) return null

                const failures: string[] = []
                for (const kind of kinds) {
                    const attempt = yield* this.fetchRemoteArchiveFrom(
                        metadata,
                        kind
                    ).pipe(Effect.result)
                    if (Result.isSuccess(attempt)) {
                        if (attempt.success !== null) return attempt.success
                        continue
                    }
                    failures.push(
                        `${kind}: ${safeRemoteReasonOf(attempt.failure)}`
                    )
                }
                if (failures.length > 0) {
                    return yield* new RuntimeConflict({
                        reason: `The archive for platform database backup '${metadata.id}' could not be read from any configured destination (${failures.join('; ')})`,
                    })
                }
                return null
            })
        }

        private fetchRemoteArchiveFrom(
            metadata: PlatformDbBackupMetadata,
            kind: BackupDestinationKind
        ): Effect.Effect<
            {
                readonly content: string
                readonly sizeBytes: number
                readonly source: 'primary' | 'secondary'
            } | null,
            unknown,
            BackupDestination
        > {
            return Effect.gen({ self: this }, function* () {
                const destination = yield* BackupDestination
                const keys = platformDbBackupObjectKeys(metadata.id)
                const head = yield* destination.head(keys.archiveKey, kind)
                if (head === null) return null
                if (
                    head.sizeBytes !== null &&
                    head.sizeBytes > MAX_PLATFORM_DB_BACKUP_DOWNLOAD_BYTES
                ) {
                    return yield* new RuntimeInvalid({
                        reason: `The ${kind} remote archive for platform database backup '${metadata.id}' is ${String(head.sizeBytes)} bytes; it exceeds the ${String(MAX_PLATFORM_DB_BACKUP_DOWNLOAD_BYTES)}-byte transfer limit`,
                    })
                }
                const object = yield* destination.download(
                    keys.archiveKey,
                    kind
                )
                if (object === null) return null
                if (
                    head.sizeBytes !== null &&
                    head.sizeBytes !== object.byteLength
                ) {
                    return yield* new RuntimeConflict({
                        reason: `The ${kind} remote archive for platform database backup '${metadata.id}' is ${String(object.byteLength)} bytes but HEAD reported ${String(head.sizeBytes)}`,
                    })
                }
                if (metadata.sha256 !== null) {
                    const actual = yield* Effect.tryPromise({
                        try: async (signal) => {
                            signal.throwIfAborted()
                            const hash = await sha256Hex(object)
                            signal.throwIfAborted()
                            return hash
                        },
                        catch: (cause) =>
                            new RuntimeConflict({
                                reason: `The ${kind} remote archive could not be checksummed: ${safeBackupRemoteError(cause)}`,
                            }),
                    })
                    if (actual !== metadata.sha256) {
                        return yield* new RuntimeConflict({
                            reason: `The ${kind} remote archive for platform database backup '${metadata.id}' does not match its recorded SHA-256; refusing to use a corrupt archive`,
                        })
                    }
                }
                return {
                    content: Buffer.from(object).toString('base64'),
                    sizeBytes: object.byteLength,
                    source: kind,
                }
            })
        }

        private deleteRemoteBackup(
            backupId: string
        ): Effect.Effect<void, unknown, BackupDestination> {
            return Effect.gen({ self: this }, function* () {
                const destination = yield* BackupDestination
                const primary = yield* destination.status()
                const secondary = yield* destination.secondaryStatus()
                const keys = platformDbBackupObjectKeys(backupId)
                for (const kind of [
                    ...(primary.configured ? (['primary'] as const) : []),
                    ...(secondary.configured ? (['secondary'] as const) : []),
                ]) {
                    yield* destination
                        .delete(keys.archiveKey, kind)
                        .pipe(Effect.ignore)
                    yield* destination
                        .delete(keys.metadataKey, kind)
                        .pipe(Effect.ignore)
                }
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
                // Retention safety: an id whose local archive is already gone
                // and whose remote copy still exists is the operator's ONLY
                // copy; automatic pruning must not remove it. An explicit
                // delete still does.
                const localArchiveIds = new Set<string>()
                for (const backup of backups) {
                    if (backup.status !== 'completed') continue
                    const sizeBytes = yield* this.statArchive(docker, backup.id)
                    if (sizeBytes !== null) localArchiveIds.add(backup.id)
                }
                const remoteCopyIds = new Set(
                    backups
                        .filter(
                            (backup) =>
                                backupRemoteCopyPresent(backup.remote) ||
                                backupRemoteCopyPresent(backup.secondary)
                        )
                        .map((backup) => backup.id)
                )
                const doomed = planPlatformDbBackupRetention(backups, keep, {
                    localArchiveIds,
                    remoteCopyIds,
                })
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
                yield* this.pruneRemoteOnly(
                    keep,
                    new Set(backups.map((backup) => backup.id))
                ).pipe(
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
         * Retention for copies whose local sidecar is gone. With only the
         * primary configured this keeps the existing behaviour. Once a
         * secondary (or a partial secondary) exists, remote-only rows are left
         * alone: the remote copy is the only remaining copy, and automatic
         * retention must not turn a lost local volume into a lost backup.
         */
        private pruneRemoteOnly(
            keep: number,
            localSidecarIds: ReadonlySet<string>
        ): Effect.Effect<void, unknown, BackupDestination> {
            return Effect.gen({ self: this }, function* () {
                const destination = yield* BackupDestination
                const status = yield* destination.status()
                const secondary = yield* destination.secondaryStatus()
                if (!status.configured) return
                if (secondary.configured || secondary.misconfigured) return
                const objects = yield* destination.list(
                    platformDbBackupListPrefix(),
                    'primary'
                )
                const remote: PlatformDbBackupMetadata[] = []
                for (const object of objects) {
                    if (!object.key.endsWith('.json')) continue
                    const sidecar = yield* destination
                        .download(object.key, 'primary')
                        .pipe(Effect.catch(() => Effect.succeed(null)))
                    if (sidecar === null) continue
                    const metadata = parsePlatformDbBackupMetadata(
                        new TextDecoder().decode(sidecar),
                        'remote'
                    )
                    // A local sidecar is the authority for its id; the local
                    // retention pass above decides that id's fate. Only truly
                    // remote-only rows are pruned here.
                    if (
                        metadata !== null &&
                        !localSidecarIds.has(metadata.id)
                    ) {
                        remote.push(metadata)
                    }
                }
                const doomed = planPlatformDbBackupRetention(remote, keep)
                for (const id of doomed) {
                    yield* this.deleteRemoteBackup(id).pipe(Effect.ignore)
                }
            })
        }

        /**
         * The archive exactly as stored (ciphertext when encrypted), read from
         * the local volume or, when it is gone, the verified remote object.
         */
        private readCiphertext(
            docker: DockerEngineShape,
            metadata: PlatformDbBackupMetadata
        ): Effect.Effect<Buffer, unknown, BackupDestination> {
            return Effect.gen({ self: this }, function* () {
                const sizeBytes = yield* this.statArchive(docker, metadata.id)
                if (sizeBytes === null) {
                    const remote = yield* this.fetchRemoteArchive(metadata)
                    if (remote === null) {
                        return yield* new RuntimeNotFound({
                            reason: `The archive for platform database backup '${metadata.id}' is missing locally and at the destination`,
                        })
                    }
                    return Buffer.from(remote.content, 'base64')
                }
                const downloaded = yield* this.runOneShot(
                    docker,
                    buildPlatformDbDownloadContainer(metadata.id)
                )
                if (downloaded.exitCode !== 0) {
                    return yield* new RuntimeConflict({
                        reason: `Platform database backup '${metadata.id}' could not be read: ${tail(downloaded.output)}`,
                    })
                }
                return Buffer.from(
                    downloaded.output.replace(/\s+/g, ''),
                    'base64'
                )
            })
        }

        /**
         * Persist drill history in the local sidecar and, when the backup has a
         * remote copy, in the destination's sidecar too. A history write must
         * never turn a completed drill into a failure; it is logged instead.
         */
        private recordDrill(
            docker: DockerEngineShape,
            metadata: PlatformDbBackupMetadata,
            drill: BackupDrillResult
        ): Effect.Effect<
            PlatformDbBackupMetadata,
            never,
            DockerEngine | BackupDestination
        > {
            return Effect.gen({ self: this }, function* () {
                const updated: PlatformDbBackupMetadata = {
                    ...metadata,
                    lastDrill: drill,
                    drills: [drill, ...metadata.drills].slice(0, 20),
                }
                if (metadata.source === 'local') {
                    yield* this.writeMetadata(docker, updated).pipe(
                        Effect.catch((cause) =>
                            Effect.logWarning(
                                `The drill history for platform database backup '${metadata.id}' could not be written locally: ${reasonOf(cause)}`
                            )
                        )
                    )
                }

                const destination = yield* BackupDestination
                const primary = yield* destination.status()
                const secondary = yield* destination.secondaryStatus()
                for (const plan of [
                    { kind: 'primary' as const, status: primary },
                    { kind: 'secondary' as const, status: secondary },
                ]) {
                    if (!plan.status.configured) continue
                    const copy = copyStateOf(metadata, plan.kind)
                    const present =
                        backupRemoteCopyPresent(copy) ||
                        metadata.sourceDestination === plan.kind
                    if (!present) continue
                    yield* this.uploadRemoteSidecar(
                        destination,
                        updated,
                        plan.kind
                    ).pipe(
                        Effect.catch((cause) =>
                            Effect.logWarning(
                                `The ${plan.kind} drill history for platform database backup '${metadata.id}' could not be written: ${safeBackupRemoteError(cause)}`
                            )
                        )
                    )
                }
                return updated
            }).pipe(
                Effect.catchCause((cause) =>
                    Effect.logWarning(
                        `The drill history for platform database backup '${metadata.id}' could not be recorded: ${String(cause)}`
                    ).pipe(Effect.as(metadata))
                )
            )
        }

        /**
         * Stream archive bytes into a volume over `exec` stdin.
         *
         * The container environment is not used: Docker/execve caps the
         * combined argv+env size far below a real archive. The writer container
         * stays alive on `sleep` and is always removed.
         */
        private writeArchiveToVolume(
            docker: DockerEngineShape,
            input: {
                readonly backupId: string
                readonly contentBase64: string
                readonly archiveVolume?: string
            }
        ): Effect.Effect<OneShotResult, unknown> {
            return Effect.gen(function* () {
                const created = yield* docker.containers.create(
                    buildPlatformDbArchiveWriterContainer(input)
                )
                return yield* Effect.gen(function* () {
                    yield* docker.containers.start(created.id)
                    return yield* docker.exec.capture(
                        created.id,
                        [
                            'sh',
                            '-c',
                            'base64 -d > "/backups/$1.dump"',
                            'write-archive',
                            input.backupId,
                        ],
                        input.contentBase64
                    )
                }).pipe(
                    Effect.ensuring(
                        docker.containers.remove(created.id).pipe(Effect.ignore)
                    )
                )
            })
        }

        private statArchive(
            docker: DockerEngineShape,
            backupId: string,
            archiveVolume: string = PLATFORM_DB_BACKUP_VOLUME
        ): Effect.Effect<number | null, unknown> {
            return Effect.gen({ self: this }, function* () {
                const result = yield* this.runOneShot(
                    docker,
                    buildPlatformDbStatContainer(backupId, archiveVolume)
                )
                if (result.exitCode !== 0) return null
                return parseSizeBytes(result.output)
            })
        }

        private sha256Archive(
            docker: DockerEngineShape,
            backupId: string,
            archiveVolume: string = PLATFORM_DB_BACKUP_VOLUME
        ): Effect.Effect<string | null, unknown> {
            return Effect.gen({ self: this }, function* () {
                const result = yield* this.runOneShot(
                    docker,
                    buildPlatformDbSha256Container(backupId, archiveVolume)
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
                encryption: unencryptedPlatformDbBackup(),
                lastDrill: null,
                drills: [],
                source: 'local',
                sourceDestination: null,
                remote: notConfiguredRemote(),
                secondary: notConfiguredRemote(),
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

function safeRemoteReasonOf(cause: unknown): string {
    return safeBackupRemoteError(reasonOf(cause))
}

function copyStateOf(
    metadata: PlatformDbBackupMetadata,
    kind: BackupDestinationKind
): BackupRemoteState {
    return kind === 'primary' ? metadata.remote : metadata.secondary
}

function withCopyState(
    metadata: PlatformDbBackupMetadata,
    kind: BackupDestinationKind,
    state: BackupRemoteState
): PlatformDbBackupMetadata {
    return kind === 'primary'
        ? { ...metadata, remote: state }
        : { ...metadata, secondary: state }
}

function failedRemoteState(reason: string): BackupRemoteState {
    return {
        status: 'failed',
        destination: null,
        objectKey: null,
        uploadedAt: null,
        sizeBytes: null,
        etag: null,
        error: reason,
    }
}

/** A sentence that names each destination's final copy state, failures included. */
function destinationCopyMessage(
    what: string,
    id: string,
    metadata: PlatformDbBackupMetadata
): string {
    const describe = (label: string, state: BackupRemoteState): string => {
        if (state.status === 'not-configured') return `${label} not configured`
        if (state.status === 'ok') return `${label} verified`
        if (state.status === 'unverified')
            return `${label} uploaded but unverified${state.error === null ? '' : `: ${state.error}`}`
        return `${label} failed${state.error === null ? '' : `: ${state.error}`}`
    }
    return `Copied ${what} '${id}': ${describe('primary', metadata.remote)}; ${describe('secondary', metadata.secondary)}.`
}

/** A drill failure is already a safe sentence; keep it bounded. */
function safeDrillFailure(cause: unknown): string {
    const reason = reasonOf(cause).replace(/\s+/g, ' ').trim()
    if (reason === '') return 'the drill failed without a message'
    return reason.length > 600 ? `…${reason.slice(-600)}` : reason
}

/** A container's log tail, bounded so an error message stays a sentence. */
function tail(output: string): string {
    const trimmed = output.trim()
    if (trimmed === '') return 'the command exited without output'
    return trimmed.length > 800 ? `…${trimmed.slice(-800)}` : trimmed
}
