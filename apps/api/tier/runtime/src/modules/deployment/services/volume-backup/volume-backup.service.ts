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
import { ProjectAccessRepository } from '@deployer/shared/core/modules/project/repositories/project-access.repository'

import {
    safeBackupRemoteError,
    volumeBackupListPrefix,
    volumeBackupObjectKeys,
} from '../../../../core/backup/backup-destination/backup-destination.rules'
import {
    BackupDestination,
    type BackupDestinationKind,
    type BackupDestinationShape,
} from '../../../../core/backup/backup-destination/backup-destination.service'
import { unencryptedBackupEncryptionSidecar } from '../../../../core/backup/backup-encryption/backup-encryption.rules'
import { BackupEncryption } from '../../../../core/backup/backup-encryption/backup-encryption.service'
import {
    RuntimeConflict,
    RuntimeInvalid,
    RuntimeNotFound,
} from '../../../../core/runtime.errors'
import { ServiceVolumeAccessPort } from '../../ports/deployment.ports'

import { VolumeBackupConfigPort } from './volume-backup.ports'
import {
    assertSafeBackupId,
    assertSafeVolumeName,
    BACKUP_VOLUME_NAME,
    backupFilename,
    buildArchiveWriterContainer,
    buildBackupContainer,
    buildDeleteContainer,
    buildDownloadContainer,
    buildDrillVerifyContainer,
    buildListMetadataContainer,
    buildReadMetadataContainer,
    buildReadRetentionContainer,
    buildRestoreContainer,
    buildStatContainer,
    buildWriteMetadataContainer,
    buildWriteRetentionContainer,
    containersMountingVolume,
    MAX_BACKUP_DOWNLOAD_BYTES,
    parseBackupMetadata,
    parseBackupMetadataLines,
    parseBackupPruneResult,
    parseSizeBytes,
    parseVolumeDrillFileCount,
    planVolumeBackupRetention,
    runningVolumeMountNames,
    toServiceVolume,
    volumeBackupScratchVolume,
    volumeRestoreDrillVolume,
    type ServiceVolume,
    type VolumeBackupMetadata,
    type VolumeBackupPruneResult,
} from './volume-backup.rules'

export type VolumeBackupAccessInput = {
    readonly serviceId: string
    readonly requesterId: string
    readonly requesterPlatformRole: PlatformRole | null
}

export type ListServiceVolumesResult = {
    readonly serviceId: string
    readonly volumes: ServiceVolume[]
}

export type ListServiceVolumeBackupsResult = {
    readonly serviceId: string
    readonly backups: VolumeBackupMetadata[]
    /** The off-host destination's configured/healthy state; never a secret. */
    readonly destination: BackupDestinationStatus
    /** The optional replica's independent configured/healthy state. */
    readonly secondaryDestination: BackupDestinationStatus
    /** Local-only, primary-only, secondary-only and dual-copy counts. */
    readonly copyCounts: BackupCopyCounts
    /** Whether NEW archives are encrypted; existing rows carry their own state. */
    readonly encryption: BackupEncryptionStatus
    /** Completed backups automatic retention keeps per service volume. */
    readonly retentionKeep: number
    /** The last automatic retention pass recorded for this service, if any. */
    readonly lastPrune: VolumeBackupPruneResult | null
}

export type CreateServiceVolumeBackupInput = VolumeBackupAccessInput & {
    readonly volumeName: string
}

export type DownloadServiceVolumeBackupResult = {
    readonly backupId: string
    readonly filename: string
    readonly contentType: 'application/gzip'
    /** Base64-encoded gzip archive; bounded by `MAX_BACKUP_DOWNLOAD_BYTES`. */
    readonly content: string
    readonly sizeBytes: number
    /** Where the bytes were read from: local volume, primary or secondary S3. */
    readonly source: BackupCopySource
}

export type RestoreServiceVolumeBackupInput = VolumeBackupAccessInput & {
    readonly backupId: string
    /** Explicit overwrite confirmation. Absent/false is a refusal. */
    readonly confirm: boolean
}

export type RestoreServiceVolumeBackupResult = {
    readonly backupId: string
    readonly volumeName: string
    readonly environment: string | null
    readonly restoredAt: string
    /** Where the archive was read from (local, primary or secondary S3). */
    readonly source: BackupCopySource
    readonly message: string
}

export type DeleteServiceVolumeBackupInput = VolumeBackupAccessInput & {
    readonly backupId: string
}

export type CopyServiceVolumeBackupResult = {
    readonly backup: VolumeBackupMetadata
    readonly message: string
}

export type VolumeBackupDrillOutcome = {
    readonly backup: VolumeBackupMetadata
    readonly drill: BackupDrillResult
    readonly message: string
}

type OneShotResult = {
    readonly exitCode: number
    readonly output: string
}

export type VolumeBackupShape = {
    /** Named volumes this service owns by the platform naming scheme or an explicit label. */
    readonly listVolumes: (
        input: VolumeBackupAccessInput
    ) => Effect.Effect<
        ListServiceVolumesResult,
        unknown,
        | DockerEngine
        | ServiceVolumeAccessPort
        | BackupDestination
        | BackupEncryption
        | ProjectAccessRepository
    >
    /** Backups recorded for this service, newest first. */
    readonly listBackups: (
        input: VolumeBackupAccessInput
    ) => Effect.Effect<
        ListServiceVolumeBackupsResult,
        unknown,
        | DockerEngine
        | ServiceVolumeAccessPort
        | BackupDestination
        | BackupEncryption
        | VolumeBackupConfigPort
        | ProjectAccessRepository
    >
    /** Compress one owned volume into the platform backup volume. */
    readonly createBackup: (
        input: CreateServiceVolumeBackupInput
    ) => Effect.Effect<
        VolumeBackupMetadata,
        unknown,
        | DockerEngine
        | ServiceVolumeAccessPort
        | BackupDestination
        | BackupEncryption
        | VolumeBackupConfigPort
        | ProjectAccessRepository
    >
    /** The archive as base64, for the dashboard's download. */
    readonly downloadBackup: (
        input: VolumeBackupAccessInput & { readonly backupId: string }
    ) => Effect.Effect<
        DownloadServiceVolumeBackupResult,
        unknown,
        | DockerEngine
        | ServiceVolumeAccessPort
        | BackupDestination
        | BackupEncryption
        | ProjectAccessRepository
    >
    /** Extract a backup back into its volume; refuses without `confirm: true`. */
    readonly restoreBackup: (
        input: RestoreServiceVolumeBackupInput
    ) => Effect.Effect<
        RestoreServiceVolumeBackupResult,
        unknown,
        | DockerEngine
        | ServiceVolumeAccessPort
        | BackupDestination
        | BackupEncryption
        | ProjectAccessRepository
    >
    readonly deleteBackup: (
        input: DeleteServiceVolumeBackupInput
    ) => Effect.Effect<
        { readonly success: boolean; readonly message: string },
        unknown,
        | DockerEngine
        | ServiceVolumeAccessPort
        | BackupDestination
        | BackupEncryption
        | ProjectAccessRepository
    >
    /** Copy a local-only archive to the configured destination. */
    readonly copyToDestination: (
        input: DeleteServiceVolumeBackupInput
    ) => Effect.Effect<
        CopyServiceVolumeBackupResult,
        unknown,
        | DockerEngine
        | ServiceVolumeAccessPort
        | BackupDestination
        | BackupEncryption
        | ProjectAccessRepository
    >
    /**
     * Restore into a generated scratch volume, verify the tar extraction and
     * remove both scratch volumes. The live volume is never mounted.
     */
    readonly drillBackup: (
        input: DeleteServiceVolumeBackupInput
    ) => Effect.Effect<
        VolumeBackupDrillOutcome,
        unknown,
        | DockerEngine
        | ServiceVolumeAccessPort
        | BackupDestination
        | BackupEncryption
        | ProjectAccessRepository
    >
}

/**
 * Local named-volume backup and restore.
 *
 * ── HONESTY RULES ───────────────────────────────────────────────────────────
 * A volume is only backed up when it is one of THIS service's volumes: the
 * naming schemes the platform produces, or an explicit `deployer.service_id`
 * label. A name that cannot be attributed is refused rather than guessed, and an
 * explicit label for another service wins over a coincidentally matching name.
 *
 * A restore overwrites the volume, so `confirm: true` is required. The runtime
 * also lists the running containers that mount the volume; without the flag the
 * refusal names them. With it, the operator's confirmation is the authority.
 *
 * ── STORAGE ─────────────────────────────────────────────────────────────────
 * Archives and sidecar metadata live in the platform Docker volume
 * `deployer-volume-backups`; nothing is written into the source volume. The
 * optional primary and secondary S3-compatible destinations are independent
 * best-effort copies, never a hidden dependency of a local backup.
 */
export class VolumeBackupService extends Context.Service<
    VolumeBackupService,
    VolumeBackupShape
>()('runtime/VolumeBackupService') {
    static readonly live = class VolumeBackupServiceImpl implements VolumeBackupShape {
        listVolumes(
            input: VolumeBackupAccessInput
        ): ReturnType<VolumeBackupShape['listVolumes']> {
            return Effect.gen({ self: this }, function* () {
                const access = yield* ServiceVolumeAccessPort
                yield* access.assertReadAccess(
                    { serviceId: input.serviceId },
                    input.requesterId,
                    input.requesterPlatformRole
                )
                const docker = yield* DockerEngine
                return {
                    serviceId: input.serviceId,
                    volumes: yield* this.ownVolumes(docker, input.serviceId),
                }
            })
        }

        listBackups(
            input: VolumeBackupAccessInput
        ): ReturnType<VolumeBackupShape['listBackups']> {
            return Effect.gen({ self: this }, function* () {
                const access = yield* ServiceVolumeAccessPort
                yield* access.assertReadAccess(
                    { serviceId: input.serviceId },
                    input.requesterId,
                    input.requesterPlatformRole
                )
                const docker = yield* DockerEngine
                const destination = yield* BackupDestination
                const encryption = yield* BackupEncryption
                const config = yield* VolumeBackupConfigPort
                const destinationStatus = yield* destination.status()
                const secondaryStatus = yield* destination.secondaryStatus()
                const encryptionStatus = yield* encryption.status()
                // A read must not create the platform volume. No volume means
                // no local backups; remote-only rows may still exist.
                const exists = yield* docker.volumes
                    .inspect(BACKUP_VOLUME_NAME)
                    .pipe(
                        Effect.map(() => true),
                        Effect.catchTag('DockerNotFound', () =>
                            Effect.succeed(false)
                        )
                    )
                const local = exists
                    ? yield* this.listLocalBackups(docker, input.serviceId)
                    : []
                const lastPrune = exists
                    ? yield* this.readLocalRetention(
                          docker,
                          input.serviceId
                      ).pipe(
                          Effect.catch((cause) =>
                              Effect.logWarning(
                                  `The last volume-backup retention result for service '${input.serviceId}' could not be read: ${safeVolumeRemoteReasonOf(cause)}`
                              ).pipe(Effect.as(null))
                          )
                      )
                    : null
                const primaryRemote = yield* this.listRemoteBackups(
                    destinationStatus,
                    input.serviceId,
                    'primary'
                )
                const secondaryRemote = yield* this.listRemoteBackups(
                    secondaryStatus,
                    input.serviceId,
                    'secondary'
                )
                const byId = new Map<string, VolumeBackupMetadata>()
                for (const backup of secondaryRemote)
                    byId.set(backup.id, backup)
                for (const backup of primaryRemote) byId.set(backup.id, backup)
                for (const backup of local) byId.set(backup.id, backup)
                const backups = [...byId.values()].sort(
                    (left, right) =>
                        Date.parse(right.createdAt) - Date.parse(left.createdAt)
                )
                return {
                    serviceId: input.serviceId,
                    backups,
                    destination: destinationStatus,
                    secondaryDestination: secondaryStatus,
                    copyCounts: countBackupCopies(backups, {
                        primary: new Set(primaryRemote.map((row) => row.id)),
                        secondary: new Set(
                            secondaryRemote.map((row) => row.id)
                        ),
                    }),
                    encryption: encryptionStatus,
                    retentionKeep: config.retentionKeep(),
                    lastPrune,
                }
            })
        }

        createBackup(
            input: CreateServiceVolumeBackupInput
        ): ReturnType<VolumeBackupShape['createBackup']> {
            return Effect.gen({ self: this }, function* () {
                const access = yield* ServiceVolumeAccessPort
                yield* access.assertServiceWriteAccess(
                    input.serviceId,
                    input.requesterId,
                    input.requesterPlatformRole
                )
                yield* this.validateVolumeName(input.volumeName)
                const docker = yield* DockerEngine
                const config = yield* VolumeBackupConfigPort

                const owned = yield* this.ownVolumes(docker, input.serviceId)
                const volume = owned.find(
                    (candidate) => candidate.name === input.volumeName
                )
                if (volume === undefined) {
                    return yield* new RuntimeInvalid({
                        reason: `Volume '${input.volumeName}' is not a volume this service owns; refusing to back up a volume that cannot be attributed to it`,
                    })
                }

                const inspected = yield* docker.volumes
                    .inspect(input.volumeName)
                    .pipe(
                        Effect.map(() => true),
                        Effect.catchTag('DockerNotFound', () =>
                            Effect.succeed(false)
                        )
                    )
                if (!inspected) {
                    return yield* new RuntimeNotFound({
                        reason: `Volume '${input.volumeName}' no longer exists`,
                    })
                }

                yield* this.ensureBackupVolume(docker)

                const encryption = yield* BackupEncryption
                const resolution = yield* encryption.resolution()
                if (resolution.kind === 'misconfigured') {
                    return yield* new RuntimeInvalid({
                        reason: `${resolution.reason}; refusing to create an unencrypted backup`,
                    })
                }

                const id = randomUUID()
                const createdAt = new Date().toISOString()
                const scratchVolume = volumeBackupScratchVolume(
                    randomUUID().replaceAll('-', '').slice(0, 16)
                )
                return yield* Effect.gen({ self: this }, function* () {
                    yield* this.ensureScratchVolume(docker, scratchVolume)
                    const created = yield* this.runOneShot(
                        docker,
                        buildBackupContainer({
                            volumeName: input.volumeName,
                            backupId: id,
                            archiveVolume: scratchVolume,
                        })
                    )
                    if (created.exitCode !== 0) {
                        yield* this.deleteArtifacts(docker, id)
                        return yield* new RuntimeConflict({
                            reason: `Backing up volume '${input.volumeName}' failed: ${tail(created.output)}`,
                        })
                    }

                    const plaintextSize = yield* this.statArchive(
                        docker,
                        id,
                        scratchVolume
                    )
                    if (plaintextSize === null || plaintextSize === 0) {
                        yield* this.deleteArtifacts(docker, id)
                        return yield* new RuntimeConflict({
                            reason: `The archive of volume '${input.volumeName}' was written but its size is zero or unreadable`,
                        })
                    }

                    const downloaded = yield* this.runOneShot(
                        docker,
                        buildDownloadContainer(id, scratchVolume)
                    )
                    if (downloaded.exitCode !== 0) {
                        yield* this.deleteArtifacts(docker, id)
                        return yield* new RuntimeConflict({
                            reason: `The archive of volume '${input.volumeName}' could not be read for encryption: ${tail(downloaded.output)}`,
                        })
                    }
                    const plaintext = Buffer.from(
                        downloaded.output.replace(/\s+/g, ''),
                        'base64'
                    )
                    if (plaintext.byteLength !== plaintextSize) {
                        yield* this.deleteArtifacts(docker, id)
                        return yield* new RuntimeConflict({
                            reason: `The archive of volume '${input.volumeName}' changed size while it was read; refusing to store it`,
                        })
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
                    const encryptionSidecar =
                        encrypted === null
                            ? unencryptedBackupEncryptionSidecar()
                            : {
                                  ...encrypted.state,
                                  nonceBase64: encrypted.nonceBase64,
                                  tagBase64: encrypted.tagBase64,
                                  plaintextSizeBytes:
                                      encrypted.plaintextSizeBytes,
                                  plaintextSha256: encrypted.plaintextSha256,
                              }

                    const written = yield* this.writeArchiveToVolume(docker, {
                        backupId: id,
                        contentBase64: ciphertext.toString('base64'),
                    })
                    if (written.exitCode !== 0) {
                        yield* this.deleteArtifacts(docker, id)
                        return yield* new RuntimeConflict({
                            reason: `The archive of volume '${input.volumeName}' could not be written to the backup volume: ${tail(written.output)}`,
                        })
                    }

                    const sizeBytes = yield* this.statArchive(docker, id)
                    if (
                        sizeBytes === null ||
                        sizeBytes !== ciphertext.byteLength
                    ) {
                        yield* this.deleteArtifacts(docker, id)
                        return yield* new RuntimeConflict({
                            reason: `The archive of volume '${input.volumeName}' was written but its stored size is wrong`,
                        })
                    }

                    const metadata: VolumeBackupMetadata = {
                        id,
                        volumeName: input.volumeName,
                        serviceId: input.serviceId,
                        environment: volume.environment,
                        sizeBytes,
                        createdAt,
                        status: 'completed',
                        encryption: encryptionSidecar,
                        lastDrill: null,
                        drills: [],
                        source: 'local',
                        sourceDestination: null,
                        remote: notConfiguredRemote(),
                        secondary: notConfiguredRemote(),
                    }
                    const sidecar = yield* this.runOneShot(
                        docker,
                        buildWriteMetadataContainer({
                            backupId: id,
                            metadata,
                        })
                    )
                    if (sidecar.exitCode !== 0) {
                        yield* this.deleteArtifacts(docker, id)
                        return yield* new RuntimeConflict({
                            reason: `The backup was written but its metadata could not be recorded: ${tail(sidecar.output)}`,
                        })
                    }

                    // Best effort: a failed upload records a safe remote failure
                    // and never turns a successful local backup into a failure.
                    const published = yield* this.publishToDestination(
                        docker,
                        metadata
                    )
                    // Automatic retention runs only after the backup is safely
                    // recorded and published. It is best effort: a prune
                    // failure is logged (and recorded) but never fails the
                    // backup or deletes the archive just created.
                    yield* this.pruneVolumeBackups(docker, {
                        serviceId: input.serviceId,
                        volumeName: input.volumeName,
                        keep: config.retentionKeep(),
                        protectId: metadata.id,
                    }).pipe(Effect.ignore)
                    return published
                }).pipe(
                    Effect.ensuring(
                        docker.volumes.remove(scratchVolume).pipe(Effect.ignore)
                    )
                )
            })
        }

        downloadBackup(
            input: VolumeBackupAccessInput & { readonly backupId: string }
        ): ReturnType<VolumeBackupShape['downloadBackup']> {
            return Effect.gen({ self: this }, function* () {
                const access = yield* ServiceVolumeAccessPort
                yield* access.assertReadAccess(
                    { serviceId: input.serviceId },
                    input.requesterId,
                    input.requesterPlatformRole
                )
                yield* this.validateBackupId(input.backupId)
                const docker = yield* DockerEngine

                const metadata = yield* this.readAnyMetadata(
                    docker,
                    input.serviceId,
                    input.backupId
                )
                if (metadata === null) {
                    return yield* new RuntimeNotFound({
                        reason: `Backup '${input.backupId}' was not found for this service`,
                    })
                }

                const encryption = yield* BackupEncryption
                let ciphertext: Buffer
                let source: BackupCopySource = 'local'
                const sizeBytes = yield* this.statArchive(
                    docker,
                    input.backupId
                )
                if (sizeBytes === null) {
                    const remote = yield* this.fetchRemoteArchive(metadata)
                    if (remote === null) {
                        return yield* new RuntimeNotFound({
                            reason: `The archive for backup '${input.backupId}' is missing`,
                        })
                    }
                    if (remote.sizeBytes > MAX_BACKUP_DOWNLOAD_BYTES) {
                        return yield* new RuntimeInvalid({
                            reason: `Backup '${input.backupId}' is ${String(remote.sizeBytes)} bytes; downloads are limited to ${String(MAX_BACKUP_DOWNLOAD_BYTES)} bytes`,
                        })
                    }
                    ciphertext = Buffer.from(remote.content, 'base64')
                    source = remote.source
                } else {
                    if (sizeBytes > MAX_BACKUP_DOWNLOAD_BYTES) {
                        return yield* new RuntimeInvalid({
                            reason: `Backup '${input.backupId}' is ${String(sizeBytes)} bytes; downloads are limited to ${String(MAX_BACKUP_DOWNLOAD_BYTES)} bytes`,
                        })
                    }
                    const downloaded = yield* this.runOneShot(
                        docker,
                        buildDownloadContainer(input.backupId)
                    )
                    if (downloaded.exitCode !== 0) {
                        return yield* new RuntimeConflict({
                            reason: `Backup '${input.backupId}' could not be read: ${tail(downloaded.output)}`,
                        })
                    }
                    const content = downloaded.output.replace(/\s+/g, '')
                    if (sizeBytes > 0 && content === '') {
                        return yield* new RuntimeConflict({
                            reason: `Backup '${input.backupId}' produced no download content`,
                        })
                    }
                    ciphertext = Buffer.from(content, 'base64')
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
                                new RuntimeConflict({ reason: error.reason })
                        )
                    )
                if (plaintext.byteLength > MAX_BACKUP_DOWNLOAD_BYTES) {
                    return yield* new RuntimeInvalid({
                        reason: `The decrypted backup '${input.backupId}' is ${String(plaintext.byteLength)} bytes; downloads are limited to ${String(MAX_BACKUP_DOWNLOAD_BYTES)} bytes`,
                    })
                }

                return {
                    backupId: input.backupId,
                    filename: backupFilename(metadata),
                    contentType: 'application/gzip' as const,
                    content: Buffer.from(plaintext).toString('base64'),
                    sizeBytes: plaintext.byteLength,
                    source,
                }
            })
        }

        restoreBackup(
            input: RestoreServiceVolumeBackupInput
        ): ReturnType<VolumeBackupShape['restoreBackup']> {
            return Effect.gen({ self: this }, function* () {
                const access = yield* ServiceVolumeAccessPort
                yield* access.assertServiceWriteAccess(
                    input.serviceId,
                    input.requesterId,
                    input.requesterPlatformRole
                )
                yield* this.validateBackupId(input.backupId)
                const docker = yield* DockerEngine

                const metadata = yield* this.readAnyMetadata(
                    docker,
                    input.serviceId,
                    input.backupId
                )
                if (metadata === null) {
                    return yield* new RuntimeNotFound({
                        reason: `Backup '${input.backupId}' was not found for this service`,
                    })
                }

                // A volume mounted by a running container is live data. The
                // caller must confirm that overwrite explicitly; the refusal
                // names the containers so the operator can stop them first. A
                // confirmed restore does not need the engine's container list.
                if (!input.confirm) {
                    const mountedBy = yield* docker.containers.list().pipe(
                        Effect.map((containers) =>
                            containersMountingVolume(
                                containers,
                                metadata.volumeName
                            )
                        ),
                        Effect.catch(() => Effect.succeed([]))
                    )
                    const mounted =
                        mountedBy.length === 0
                            ? ''
                            : ` It is currently mounted by running container${mountedBy.length === 1 ? '' : 's'} ${mountedBy.join(', ')}.`
                    return yield* new RuntimeInvalid({
                        reason: `Restoring backup '${input.backupId}' writes the backup over volume '${metadata.volumeName}'; files that are not in the backup remain.${mounted} Pass confirm: true to proceed.`,
                    })
                }

                const inspected = yield* docker.volumes
                    .inspect(metadata.volumeName)
                    .pipe(
                        Effect.map(() => true),
                        Effect.catchTag('DockerNotFound', () =>
                            Effect.succeed(false)
                        )
                    )
                if (!inspected) {
                    return yield* new RuntimeNotFound({
                        reason: `Volume '${metadata.volumeName}' no longer exists; it cannot be restored into`,
                    })
                }

                // The name in an old sidecar could since have been reused by
                // another service. Restoring into a volume the service no
                // longer owns would overwrite someone else's data.
                const stillOwned = yield* this.ownVolumes(
                    docker,
                    input.serviceId
                )
                if (
                    !stillOwned.some(
                        (volume) => volume.name === metadata.volumeName
                    )
                ) {
                    return yield* new RuntimeInvalid({
                        reason: `Volume '${metadata.volumeName}' is not currently a volume this service owns; refusing to restore into it`,
                    })
                }

                let source: BackupCopySource = 'local'
                let sizeBytes = yield* this.statArchive(docker, input.backupId)
                if (sizeBytes === null) {
                    // Restore a remote-only backup by materialising exactly the
                    // bytes a destination holds, then extracting them. The
                    // primary is preferred, then the secondary; both are
                    // checksum-verified against the upload metadata.
                    const remote = yield* this.fetchRemoteArchive(
                        metadata,
                        'restore'
                    )
                    if (remote === null) {
                        return yield* new RuntimeNotFound({
                            reason: `The archive for backup '${input.backupId}' is missing locally and at the destination`,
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
                            reason: `The remote archive for backup '${input.backupId}' could not be written locally: ${tail(materialised.output)}`,
                        })
                    }
                    sizeBytes = yield* this.statArchive(docker, input.backupId)
                    if (sizeBytes === null || sizeBytes === 0) {
                        return yield* new RuntimeConflict({
                            reason: `The remote archive for backup '${input.backupId}' produced no usable local file`,
                        })
                    }
                }

                const encryption = yield* BackupEncryption
                let archiveVolume = BACKUP_VOLUME_NAME
                let scratchVolume: string | null = null
                if (metadata.encryption.status === 'encrypted') {
                    const downloaded = yield* this.runOneShot(
                        docker,
                        buildDownloadContainer(input.backupId)
                    )
                    if (downloaded.exitCode !== 0) {
                        return yield* new RuntimeConflict({
                            reason: `The encrypted archive for backup '${input.backupId}' could not be read: ${tail(downloaded.output)}`,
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
                    scratchVolume = volumeBackupScratchVolume(
                        randomUUID().replaceAll('-', '').slice(0, 16)
                    )
                    yield* this.ensureScratchVolume(docker, scratchVolume)
                    const staged = yield* this.writeArchiveToVolume(docker, {
                        backupId: input.backupId,
                        contentBase64:
                            Buffer.from(plaintext).toString('base64'),
                        archiveVolume: scratchVolume,
                    })
                    const stagedSize = yield* this.statArchive(
                        docker,
                        input.backupId,
                        scratchVolume
                    )
                    if (
                        staged.exitCode !== 0 ||
                        stagedSize === null ||
                        stagedSize !== plaintext.byteLength
                    ) {
                        yield* docker.volumes
                            .remove(scratchVolume)
                            .pipe(Effect.ignore)
                        return yield* new RuntimeConflict({
                            reason: `The decrypted archive for backup '${input.backupId}' could not be staged for restore`,
                        })
                    }
                    archiveVolume = scratchVolume
                }

                return yield* Effect.gen({ self: this }, function* () {
                    const restored = yield* this.runOneShot(
                        docker,
                        buildRestoreContainer({
                            volumeName: metadata.volumeName,
                            backupId: input.backupId,
                            archiveVolume,
                        })
                    )
                    if (restored.exitCode !== 0) {
                        return yield* new RuntimeConflict({
                            reason: `Restoring backup '${input.backupId}' failed: ${tail(restored.output)}`,
                        })
                    }

                    return {
                        backupId: input.backupId,
                        volumeName: metadata.volumeName,
                        environment: metadata.environment,
                        restoredAt: new Date().toISOString(),
                        source,
                        message: `Restored backup '${input.backupId}' into volume '${metadata.volumeName}'`,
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
         * Manual restore drill. The archive is decrypted into a generated
         * scratch archive volume, extracted into a generated scratch target
         * volume, verified and removed. The live service volume is never
         * mounted or written.
         */
        drillBackup(
            input: DeleteServiceVolumeBackupInput
        ): ReturnType<VolumeBackupShape['drillBackup']> {
            return Effect.gen({ self: this }, function* () {
                const access = yield* ServiceVolumeAccessPort
                yield* access.assertServiceWriteAccess(
                    input.serviceId,
                    input.requesterId,
                    input.requesterPlatformRole
                )
                yield* this.validateBackupId(input.backupId)
                const docker = yield* DockerEngine
                const metadata = yield* this.readAnyMetadata(
                    docker,
                    input.serviceId,
                    input.backupId
                )
                if (metadata === null) {
                    return yield* new RuntimeNotFound({
                        reason: `Backup '${input.backupId}' was not found for this service`,
                    })
                }
                if (metadata.status !== 'completed') {
                    return yield* new RuntimeConflict({
                        reason: `Backup '${input.backupId}' is ${metadata.status}; it cannot be drilled`,
                    })
                }

                const encryption = yield* BackupEncryption
                const token = randomUUID().replaceAll('-', '').slice(0, 16)
                const archiveScratch = volumeBackupScratchVolume(token)
                const targetScratch = volumeRestoreDrillVolume(token)
                const startedAt = new Date().toISOString()
                const startedMs = Date.now()

                const attempt = Effect.gen({ self: this }, function* () {
                    const ciphertext = yield* this.readCiphertext(
                        docker,
                        metadata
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

                    yield* this.ensureScratchVolume(docker, archiveScratch)
                    yield* this.ensureScratchVolume(docker, targetScratch)
                    const staged = yield* this.writeArchiveToVolume(docker, {
                        backupId: input.backupId,
                        contentBase64:
                            Buffer.from(plaintext).toString('base64'),
                        archiveVolume: archiveScratch,
                    })
                    if (staged.exitCode !== 0) {
                        return yield* new RuntimeConflict({
                            reason: `The decrypted archive could not be staged for the drill: ${tail(staged.output)}`,
                        })
                    }

                    const extracted = yield* this.runOneShot(
                        docker,
                        buildRestoreContainer({
                            volumeName: metadata.volumeName,
                            backupId: input.backupId,
                            archiveVolume: archiveScratch,
                            targetVolume: targetScratch,
                        })
                    )
                    if (extracted.exitCode !== 0) {
                        return yield* new RuntimeConflict({
                            reason: `The drill extraction failed: ${tail(extracted.output)}`,
                        })
                    }

                    const verified = yield* this.runOneShot(
                        docker,
                        buildDrillVerifyContainer({
                            backupId: input.backupId,
                            archiveVolume: archiveScratch,
                            targetVolume: targetScratch,
                        })
                    )
                    const fileCount = parseVolumeDrillFileCount(verified.output)
                    if (verified.exitCode !== 0 || fileCount === null) {
                        return yield* new RuntimeConflict({
                            reason: `The drill verification failed: ${tail(verified.output)}`,
                        })
                    }
                    return fileCount
                }).pipe(
                    Effect.ensuring(
                        Effect.gen({ self: this }, function* () {
                            yield* docker.volumes
                                .remove(archiveScratch)
                                .pipe(Effect.ignore)
                            yield* docker.volumes
                                .remove(targetScratch)
                                .pipe(Effect.ignore)
                        })
                    )
                )

                const outcome = yield* attempt.pipe(Effect.result)
                const fileCount = Result.isSuccess(outcome)
                    ? outcome.success
                    : null
                const failureReason = Result.isFailure(outcome)
                    ? safeDrillFailure(outcome.failure)
                    : null
                const finishedAt = new Date().toISOString()
                const drill: BackupDrillResult = {
                    status: failureReason === null ? 'passed' : 'failed',
                    kind: 'volume',
                    startedAt,
                    finishedAt,
                    durationMs: Math.max(0, Date.now() - startedMs),
                    scratchName: targetScratch,
                    tableCount: null,
                    fileCount,
                    message:
                        failureReason === null
                            ? `Restore drill passed: extracted into scratch volume '${targetScratch}' (${String(fileCount ?? 0)} files) and removed it. The live volume was not mounted.`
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
            input: DeleteServiceVolumeBackupInput
        ): ReturnType<VolumeBackupShape['deleteBackup']> {
            return Effect.gen({ self: this }, function* () {
                const access = yield* ServiceVolumeAccessPort
                yield* access.assertServiceWriteAccess(
                    input.serviceId,
                    input.requesterId,
                    input.requesterPlatformRole
                )
                yield* this.validateBackupId(input.backupId)
                const docker = yield* DockerEngine

                const metadata = yield* this.readAnyMetadata(
                    docker,
                    input.serviceId,
                    input.backupId
                )
                if (metadata === null) {
                    return yield* new RuntimeNotFound({
                        reason: `Backup '${input.backupId}' was not found for this service`,
                    })
                }

                if (metadata.source === 'local') {
                    const removed = yield* this.runOneShot(
                        docker,
                        buildDeleteContainer(input.backupId)
                    )
                    if (removed.exitCode !== 0) {
                        return yield* new RuntimeConflict({
                            reason: `Backup '${input.backupId}' could not be deleted: ${tail(removed.output)}`,
                        })
                    }
                }
                yield* this.deleteRemoteBackup(metadata).pipe(
                    Effect.catch((cause) =>
                        Effect.logWarning(
                            `Backup '${input.backupId}' was deleted locally but its remote copy could not be removed: ${safeBackupRemoteError(cause)}`
                        )
                    )
                )

                return {
                    success: true,
                    message: `Deleted backup '${input.backupId}' of volume '${metadata.volumeName}'${metadata.source === 'remote' ? ' from the off-host destination' : ''}`,
                }
            })
        }

        /** Copy an existing local-only backup to the configured destination. */
        copyToDestination(
            input: DeleteServiceVolumeBackupInput
        ): ReturnType<VolumeBackupShape['copyToDestination']> {
            return Effect.gen({ self: this }, function* () {
                const access = yield* ServiceVolumeAccessPort
                yield* access.assertServiceWriteAccess(
                    input.serviceId,
                    input.requesterId,
                    input.requesterPlatformRole
                )
                yield* this.validateBackupId(input.backupId)
                const docker = yield* DockerEngine
                const destination = yield* BackupDestination

                const metadata = yield* this.readLocalMetadata(
                    docker,
                    input.serviceId,
                    input.backupId
                )
                if (metadata === null) {
                    return yield* new RuntimeNotFound({
                        reason: `Backup '${input.backupId}' was not found locally for this service`,
                    })
                }
                if (metadata.status !== 'completed') {
                    return yield* new RuntimeConflict({
                        reason: `Backup '${input.backupId}' is ${metadata.status}; there is no archive to copy`,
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
                                ? `Copied backup '${input.backupId}' to ${backup.remote.destination ?? 'the destination'}`
                                : backup.remote.status === 'unverified'
                                  ? `Uploaded backup '${input.backupId}', but it could not be verified: ${backup.remote.error ?? 'the destination did not confirm the checksum'}`
                                  : `The copy of backup '${input.backupId}' failed: ${backup.remote.error ?? 'unknown destination error'}`,
                    }
                }
                return {
                    backup,
                    message: volumeDestinationCopyMessage(
                        input.backupId,
                        backup
                    ),
                }
            })
        }

        /** Volumes the engine still has, attributed to this service. */
        private ownVolumes(
            docker: DockerEngineShape,
            serviceId: string
        ): Effect.Effect<ServiceVolume[], unknown> {
            return Effect.gen(function* () {
                const listed = yield* docker.volumes.list()
                const runningMounts = yield* docker.containers.list().pipe(
                    Effect.map((containers) =>
                        runningVolumeMountNames(containers)
                    ),
                    // An engine that cannot list running containers must
                    // report "in use unknown", not a guessed `false`.
                    Effect.catch(() => Effect.succeed(null))
                )

                return listed
                    .flatMap((volume) => {
                        const mapped = toServiceVolume(
                            volume,
                            serviceId,
                            runningMounts
                        )
                        return mapped === null ? [] : [mapped]
                    })
                    .sort((left, right) => left.name.localeCompare(right.name))
            })
        }

        private ensureBackupVolume(
            docker: DockerEngineShape
        ): Effect.Effect<void, RuntimeConflict> {
            return Effect.gen(function* () {
                // `Volumes.ensure` deliberately treats a create race as an
                // adopted success; inspect after it so a create that actually
                // failed cannot reach a one-shot container as a bare mount error.
                yield* docker.volumes.ensure(BACKUP_VOLUME_NAME)
                yield* docker.volumes.inspect(BACKUP_VOLUME_NAME)
            }).pipe(
                Effect.mapError(
                    (cause) =>
                        new RuntimeConflict({
                            reason: `The backup volume '${BACKUP_VOLUME_NAME}' could not be prepared: ${String(cause)}`,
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
                            reason: `The backup scratch volume '${scratchVolume}' could not be prepared: ${String(cause)}`,
                        })
                )
            )
        }

        private readLocalMetadata(
            docker: DockerEngineShape,
            serviceId: string,
            backupId: string
        ): Effect.Effect<VolumeBackupMetadata | null, unknown> {
            return Effect.gen({ self: this }, function* () {
                const result = yield* this.runOneShot(
                    docker,
                    buildReadMetadataContainer(backupId)
                )
                if (result.exitCode !== 0) return null
                const metadata = parseBackupMetadata(result.output)
                if (metadata === null) {
                    return yield* new RuntimeConflict({
                        reason: `Backup '${backupId}' has unreadable metadata`,
                    })
                }
                if (
                    metadata.id !== backupId ||
                    metadata.serviceId !== serviceId
                ) {
                    // Another service's backup is indistinguishable from one
                    // that does not exist: never confirm it to this caller.
                    return null
                }
                return metadata
            })
        }

        private readAnyMetadata(
            docker: DockerEngineShape,
            serviceId: string,
            backupId: string
        ): Effect.Effect<
            VolumeBackupMetadata | null,
            unknown,
            BackupDestination
        > {
            return Effect.gen({ self: this }, function* () {
                const local = yield* this.readLocalMetadata(
                    docker,
                    serviceId,
                    backupId
                )
                if (local !== null) return local
                const destination = yield* BackupDestination
                const primary = yield* destination.status()
                if (primary.configured) {
                    const remote = yield* this.readRemoteMetadata(
                        serviceId,
                        backupId,
                        'primary'
                    )
                    if (remote !== null) return remote
                }
                const secondary = yield* destination.secondaryStatus()
                if (secondary.configured) {
                    return yield* this.readRemoteMetadata(
                        serviceId,
                        backupId,
                        'secondary'
                    )
                }
                return null
            })
        }

        private readRemoteMetadata(
            serviceId: string,
            backupId: string,
            kind: BackupDestinationKind
        ): Effect.Effect<
            VolumeBackupMetadata | null,
            unknown,
            BackupDestination
        > {
            return Effect.gen({ self: this }, function* () {
                const destination = yield* BackupDestination
                const keys = volumeBackupObjectKeys(serviceId, backupId)
                const object = yield* destination
                    .download(keys.metadataKey, kind)
                    .pipe(
                        Effect.catch((cause) =>
                            Effect.logWarning(
                                `The ${kind} sidecar for volume backup '${backupId}' could not be read: ${safeBackupRemoteError(cause)}`
                            ).pipe(Effect.as(null))
                        )
                    )
                if (object === null) return null
                const parsed = parseBackupMetadata(
                    new TextDecoder().decode(object),
                    'remote'
                )
                return parsed !== null &&
                    parsed.id === backupId &&
                    parsed.serviceId === serviceId
                    ? { ...parsed, sourceDestination: kind }
                    : null
            })
        }

        private listLocalBackups(
            docker: DockerEngineShape,
            serviceId: string
        ): Effect.Effect<VolumeBackupMetadata[], unknown> {
            return Effect.gen({ self: this }, function* () {
                const listed = yield* this.runOneShot(
                    docker,
                    buildListMetadataContainer()
                )
                if (listed.exitCode !== 0) {
                    return yield* new RuntimeConflict({
                        reason: `The backup volume could not be listed: ${tail(listed.output)}`,
                    })
                }
                return parseBackupMetadataLines(listed.output).filter(
                    (backup) => backup.serviceId === serviceId
                )
            })
        }

        /** The last automatic-retention result recorded for this service. */
        private readLocalRetention(
            docker: DockerEngineShape,
            serviceId: string
        ): Effect.Effect<VolumeBackupPruneResult | null, unknown> {
            return Effect.gen({ self: this }, function* () {
                const result = yield* this.runOneShot(
                    docker,
                    buildReadRetentionContainer(serviceId)
                )
                if (result.exitCode !== 0) return null
                return parseBackupPruneResult(result.output)
            })
        }

        private writeRetention(
            docker: DockerEngineShape,
            serviceId: string,
            result: VolumeBackupPruneResult
        ): Effect.Effect<boolean, unknown> {
            return Effect.gen({ self: this }, function* () {
                const written = yield* this.runOneShot(
                    docker,
                    buildWriteRetentionContainer({ serviceId, result })
                )
                if (written.exitCode !== 0) {
                    yield* Effect.logWarning(
                        `The retention result for service '${serviceId}' could not be recorded: ${tail(written.output)}`
                    )
                    return false
                }
                return true
            })
        }

        /**
         * Automatic retention for one service volume. It reads the local
         * sidecars, protects the newest completed backup (and the one just
         * created), and deletes older completed backups locally and at every
         * configured destination. Failed and in-flight rows are ignored.
         *
         * This method never fails the caller: every failure is logged and
         * returned as a result, so a prune can never undo a successful backup.
         */
        private pruneVolumeBackups(
            docker: DockerEngineShape,
            input: {
                readonly serviceId: string
                readonly volumeName: string
                readonly keep: number
                readonly protectId: string
            }
        ): Effect.Effect<VolumeBackupPruneResult, never, BackupDestination> {
            const at = new Date().toISOString()
            const limit = Math.max(1, Math.floor(input.keep))
            const failure = (error: string): VolumeBackupPruneResult => ({
                at,
                volumeName: input.volumeName,
                keep: limit,
                completedCount: 0,
                prunedCount: 0,
                prunedBackupIds: [],
                skippedRemoteOnlyCount: 0,
                skippedRemoteOnlyIds: [],
                failed: true,
                error,
            })

            return Effect.gen({ self: this }, function* () {
                const listed = yield* this.runOneShot(
                    docker,
                    buildListMetadataContainer()
                )
                if (listed.exitCode !== 0) {
                    yield* Effect.logWarning(
                        `Volume-backup retention could not list the backup volume: ${tail(listed.output)}`
                    )
                    const failed = failure(
                        `The backup volume could not be listed: ${tail(listed.output)}`
                    )
                    yield* this.writeRetention(
                        docker,
                        input.serviceId,
                        failed
                    ).pipe(Effect.ignore)
                    return failed
                }
                const backups = parseBackupMetadataLines(listed.output).filter(
                    (backup) =>
                        backup.serviceId === input.serviceId &&
                        backup.volumeName === input.volumeName
                )
                const completed = backups.filter(
                    (backup) => backup.status === 'completed'
                )

                // Cross-copy safety: only an id with no local archive AND a
                // remote copy is the operator's only remaining copy. It is
                // never a prune candidate. A stat error is treated as "local
                // archive not found"; the remote-copy check then keeps it.
                const localArchiveIds = new Set<string>()
                for (const backup of completed) {
                    const sizeBytes = yield* this.statArchive(
                        docker,
                        backup.id
                    ).pipe(Effect.catch(() => Effect.succeed(null)))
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
                const plan = planVolumeBackupRetention(backups, limit, {
                    localArchiveIds,
                    remoteCopyIds,
                    protectId: input.protectId,
                })
                const byId = new Map(
                    backups.map((backup) => [backup.id, backup] as const)
                )

                const prunedBackupIds: string[] = []
                const failures: string[] = []
                for (const id of plan.prunedIds) {
                    const removed = yield* this.runOneShot(
                        docker,
                        buildDeleteContainer(id)
                    ).pipe(Effect.result)
                    if (
                        Result.isFailure(removed) ||
                        removed.success.exitCode !== 0
                    ) {
                        const reason = Result.isFailure(removed)
                            ? safeVolumeRemoteReasonOf(removed.failure)
                            : tail(removed.success.output)
                        failures.push(
                            `backup '${id}' could not be deleted locally: ${reason}`
                        )
                        continue
                    }
                    prunedBackupIds.push(id)
                    const metadata = byId.get(id)
                    if (metadata !== undefined) {
                        yield* this.deleteRemoteBackup(metadata).pipe(
                            Effect.catch((cause) =>
                                Effect.logWarning(
                                    `The remote copy of pruned volume backup '${id}' could not be deleted: ${safeBackupRemoteError(cause)}`
                                )
                            )
                        )
                    }
                }

                const result: VolumeBackupPruneResult = {
                    at,
                    volumeName: input.volumeName,
                    keep: limit,
                    completedCount: plan.completedCount,
                    prunedCount: prunedBackupIds.length,
                    prunedBackupIds,
                    skippedRemoteOnlyCount: plan.skippedRemoteOnlyIds.length,
                    skippedRemoteOnlyIds: plan.skippedRemoteOnlyIds,
                    failed: failures.length > 0,
                    error: failures[0] ?? null,
                }
                // Recording the result is best effort too; the pass itself is
                // already complete when this runs.
                yield* this.writeRetention(
                    docker,
                    input.serviceId,
                    result
                ).pipe(Effect.ignore)
                return result
            }).pipe(
                Effect.catchCause((cause) =>
                    Effect.gen({ self: this }, function* () {
                        const reason = safeVolumeRemoteReasonOf(cause)
                        yield* Effect.logWarning(
                            `Volume-backup retention for volume '${input.volumeName}' failed: ${reason}`
                        )
                        const failed = failure(
                            `The retention pass failed: ${reason}`
                        )
                        yield* this.writeRetention(
                            docker,
                            input.serviceId,
                            failed
                        ).pipe(Effect.ignore)
                        return failed
                    })
                )
            )
        }

        private listRemoteBackups(
            status: BackupDestinationStatus,
            serviceId: string,
            kind: BackupDestinationKind
        ): Effect.Effect<VolumeBackupMetadata[], unknown, BackupDestination> {
            if (!status.configured) return Effect.succeed([])
            return Effect.gen({ self: this }, function* () {
                const destination = yield* BackupDestination
                const objects = yield* destination
                    .list(volumeBackupListPrefix(serviceId), kind)
                    .pipe(
                        Effect.catch((cause) =>
                            Effect.logWarning(
                                `The ${kind} off-host volume backup list could not be read: ${safeBackupRemoteError(cause)}`
                            ).pipe(Effect.as([]))
                        )
                    )
                const backups: VolumeBackupMetadata[] = []
                for (const object of objects) {
                    if (!object.key.endsWith('.json')) continue
                    const sidecar = yield* destination
                        .download(object.key, kind)
                        .pipe(Effect.catch(() => Effect.succeed(null)))
                    if (sidecar === null) continue
                    const metadata = parseBackupMetadata(
                        new TextDecoder().decode(sidecar),
                        'remote'
                    )
                    if (
                        metadata?.serviceId !== serviceId ||
                        metadata.status !== 'completed'
                    ) {
                        continue
                    }
                    // A sidecar without its object is not a restorable backup.
                    const archive = yield* destination
                        .head(
                            volumeBackupObjectKeys(serviceId, metadata.id)
                                .archiveKey,
                            kind
                        )
                        .pipe(Effect.catch(() => Effect.succeed(null)))
                    if (archive === null) continue
                    backups.push({ ...metadata, sourceDestination: kind })
                }
                return backups
            })
        }

        /**
         * Best effort: the local backup remains successful on any remote
         * failure. The primary and secondary are independent; one failing
         * never rolls back the other copy or the local archive.
         */
        private publishToDestination(
            docker: DockerEngineShape,
            metadata: VolumeBackupMetadata,
            onlyMissing = false
        ): Effect.Effect<
            VolumeBackupMetadata,
            unknown,
            DockerEngine | BackupDestination
        > {
            return Effect.gen({ self: this }, function* () {
                const destination = yield* BackupDestination
                const plans: readonly {
                    readonly kind: BackupDestinationKind
                    readonly status: BackupDestinationStatus
                }[] = [
                    { kind: 'primary', status: yield* destination.status() },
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
                                volumeCopyStateOf(updated, plan.kind)
                            )
                        )
                    ) {
                        updated = withVolumeCopyState(
                            updated,
                            plan.kind,
                            failedVolumeRemoteState(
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
                                volumeCopyStateOf(updated, plan.kind)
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
                    const reason = safeVolumeRemoteReasonOf(read.failure)
                    for (const target of targets) {
                        updated = withVolumeCopyState(
                            updated,
                            target.kind,
                            failedVolumeRemoteState(reason)
                        )
                    }
                    yield* this.writeMetadata(docker, updated)
                    return updated
                }
                const { body, sha256 } = read.success

                for (const target of targets) {
                    const outcome = yield* destination
                        .upload(
                            {
                                key: volumeBackupObjectKeys(
                                    metadata.serviceId,
                                    metadata.id
                                ).archiveKey,
                                body,
                                sha256,
                                contentType: 'application/gzip',
                                metadata: {
                                    'backup-id': metadata.id,
                                    'backup-kind': 'service-volume',
                                    'service-id': metadata.serviceId,
                                },
                            },
                            target.kind
                        )
                        .pipe(Effect.result)
                    updated = withVolumeCopyState(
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
                            : failedVolumeRemoteState(
                                  safeVolumeRemoteReasonOf(outcome.failure)
                              )
                    )
                }

                for (const target of targets) {
                    if (
                        !backupRemoteCopyPresent(
                            volumeCopyStateOf(updated, target.kind)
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
                        updated = withVolumeCopyState(
                            updated,
                            target.kind,
                            failedVolumeRemoteState(
                                safeVolumeRemoteReasonOf(sidecar.failure)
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
            metadata: VolumeBackupMetadata
        ): Effect.Effect<
            { readonly body: Buffer; readonly sha256: string },
            unknown
        > {
            return Effect.gen({ self: this }, function* () {
                const downloaded = yield* this.runOneShot(
                    docker,
                    buildDownloadContainer(metadata.id)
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
                    try: () => sha256Hex(body),
                    catch: (cause) =>
                        new RuntimeConflict({
                            reason: `The local archive could not be checksummed: ${safeBackupRemoteError(cause)}`,
                        }),
                })
                return { body, sha256 }
            })
        }

        private uploadRemoteSidecar(
            destination: BackupDestinationShape,
            metadata: VolumeBackupMetadata,
            kind: BackupDestinationKind
        ): Effect.Effect<void, unknown, BackupDestination> {
            return Effect.gen({ self: this }, function* () {
                const sidecar = new TextEncoder().encode(
                    JSON.stringify(metadata)
                )
                const sha256 = yield* Effect.tryPromise({
                    try: () => sha256Hex(sidecar),
                    catch: (cause) =>
                        new RuntimeConflict({
                            reason: `The backup sidecar could not be checksummed: ${safeBackupRemoteError(cause)}`,
                        }),
                })
                yield* destination.upload(
                    {
                        key: volumeBackupObjectKeys(
                            metadata.serviceId,
                            metadata.id
                        ).metadataKey,
                        body: sidecar,
                        sha256,
                        contentType: 'application/json',
                        metadata: {
                            'backup-id': metadata.id,
                            'backup-kind': 'service-volume',
                            'service-id': metadata.serviceId,
                        },
                    },
                    kind
                )
            })
        }

        private writeMetadata(
            docker: DockerEngineShape,
            metadata: VolumeBackupMetadata
        ): Effect.Effect<boolean, unknown> {
            return Effect.gen({ self: this }, function* () {
                const written = yield* this.runOneShot(
                    docker,
                    buildWriteMetadataContainer({
                        backupId: metadata.id,
                        metadata,
                    })
                )
                if (written.exitCode !== 0) {
                    yield* Effect.logWarning(
                        `The sidecar for volume backup '${metadata.id}' could not be updated: ${tail(written.output)}`
                    )
                    return false
                }
                return true
            })
        }

        /**
         * Fetch a remote archive with the documented fallback: primary first,
         * then secondary. Both are verified against the upload metadata; a
         * corrupt copy is skipped only when another copy verifies.
         */
        private fetchRemoteArchive(
            metadata: VolumeBackupMetadata,
            mode: 'download' | 'restore' = 'download'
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
                        kind,
                        mode
                    ).pipe(Effect.result)
                    if (Result.isSuccess(attempt)) {
                        if (attempt.success !== null) return attempt.success
                        continue
                    }
                    failures.push(
                        `${kind}: ${safeVolumeRemoteReasonOf(attempt.failure)}`
                    )
                }
                if (failures.length > 0) {
                    return yield* new RuntimeConflict({
                        reason: `The archive for backup '${metadata.id}' could not be read from any configured destination (${failures.join('; ')})`,
                    })
                }
                return null
            })
        }

        private fetchRemoteArchiveFrom(
            metadata: VolumeBackupMetadata,
            kind: BackupDestinationKind,
            mode: 'download' | 'restore'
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
                const keys = volumeBackupObjectKeys(
                    metadata.serviceId,
                    metadata.id
                )
                const head = yield* destination.head(keys.archiveKey, kind)
                if (head === null) return null
                if (
                    head.sizeBytes !== null &&
                    head.sizeBytes > MAX_BACKUP_DOWNLOAD_BYTES
                ) {
                    return yield* new RuntimeInvalid({
                        reason: `The ${kind} remote archive for backup '${metadata.id}' is ${String(head.sizeBytes)} bytes; it exceeds the ${String(MAX_BACKUP_DOWNLOAD_BYTES)}-byte transfer limit`,
                    })
                }
                if (mode === 'restore' && head.sha256 === null) {
                    return yield* new RuntimeConflict({
                        reason: `The ${kind} remote archive for backup '${metadata.id}' has no recorded SHA-256; refusing to restore an unverified archive`,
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
                        reason: `The ${kind} remote archive for backup '${metadata.id}' is ${String(object.byteLength)} bytes but HEAD reported ${String(head.sizeBytes)}`,
                    })
                }
                const sha = yield* Effect.tryPromise({
                    try: () => sha256Hex(object),
                    catch: (cause) =>
                        new RuntimeConflict({
                            reason: `The ${kind} remote archive could not be checksummed: ${safeBackupRemoteError(cause)}`,
                        }),
                })
                if (head.sha256 !== null && head.sha256 !== sha) {
                    return yield* new RuntimeConflict({
                        reason: `The ${kind} remote archive for backup '${metadata.id}' does not match the SHA-256 recorded on upload; refusing to use a corrupt archive`,
                    })
                }
                return {
                    content: Buffer.from(object).toString('base64'),
                    sizeBytes: object.byteLength,
                    source: kind,
                }
            })
        }

        private deleteRemoteBackup(
            metadata: VolumeBackupMetadata
        ): Effect.Effect<void, unknown, BackupDestination> {
            return Effect.gen({ self: this }, function* () {
                const destination = yield* BackupDestination
                const primary = yield* destination.status()
                const secondary = yield* destination.secondaryStatus()
                const keys = volumeBackupObjectKeys(
                    metadata.serviceId,
                    metadata.id
                )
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

        /** The stored archive (ciphertext when encrypted) from local or S3. */
        private readCiphertext(
            docker: DockerEngineShape,
            metadata: VolumeBackupMetadata
        ): Effect.Effect<Buffer, unknown, BackupDestination> {
            return Effect.gen({ self: this }, function* () {
                const sizeBytes = yield* this.statArchive(docker, metadata.id)
                if (sizeBytes === null) {
                    const remote = yield* this.fetchRemoteArchive(
                        metadata,
                        'restore'
                    )
                    if (remote === null) {
                        return yield* new RuntimeNotFound({
                            reason: `The archive for backup '${metadata.id}' is missing locally and at the destination`,
                        })
                    }
                    return Buffer.from(remote.content, 'base64')
                }
                const downloaded = yield* this.runOneShot(
                    docker,
                    buildDownloadContainer(metadata.id)
                )
                if (downloaded.exitCode !== 0) {
                    return yield* new RuntimeConflict({
                        reason: `Backup '${metadata.id}' could not be read: ${tail(downloaded.output)}`,
                    })
                }
                return Buffer.from(
                    downloaded.output.replace(/\s+/g, ''),
                    'base64'
                )
            })
        }

        /** Best-effort drill history in the local sidecar and its remote copy. */
        private recordDrill(
            docker: DockerEngineShape,
            metadata: VolumeBackupMetadata,
            drill: BackupDrillResult
        ): Effect.Effect<
            VolumeBackupMetadata,
            never,
            DockerEngine | BackupDestination
        > {
            return Effect.gen({ self: this }, function* () {
                const updated: VolumeBackupMetadata = {
                    ...metadata,
                    lastDrill: drill,
                    drills: [drill, ...metadata.drills].slice(0, 20),
                }
                if (metadata.source === 'local') {
                    yield* this.writeMetadata(docker, updated).pipe(
                        Effect.catch((cause) =>
                            Effect.logWarning(
                                `The drill history for backup '${metadata.id}' could not be written locally: ${String(cause)}`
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
                    const copy = volumeCopyStateOf(metadata, plan.kind)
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
                                `The ${plan.kind} drill history for backup '${metadata.id}' could not be written: ${safeBackupRemoteError(cause)}`
                            )
                        )
                    )
                }
                return updated
            }).pipe(
                Effect.catchCause((cause) =>
                    Effect.logWarning(
                        `The drill history for backup '${metadata.id}' could not be recorded: ${String(cause)}`
                    ).pipe(Effect.as(metadata))
                )
            )
        }

        /** Stream bytes into a volume over `exec` stdin; never a container env. */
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
                    buildArchiveWriterContainer(input)
                )
                return yield* Effect.gen(function* () {
                    yield* docker.containers.start(created.id)
                    return yield* docker.exec.capture(
                        created.id,
                        [
                            'sh',
                            '-c',
                            'base64 -d > "/backups/$1.tar.gz"',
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
            archiveVolume: string = BACKUP_VOLUME_NAME
        ): Effect.Effect<number | null, unknown> {
            return Effect.gen({ self: this }, function* () {
                const result = yield* this.runOneShot(
                    docker,
                    buildStatContainer({ backupId, archiveVolume })
                )
                if (result.exitCode !== 0) return null
                return parseSizeBytes(result.output)
            })
        }

        private deleteArtifacts(
            docker: DockerEngineShape,
            backupId: string
        ): Effect.Effect<void> {
            return this.runOneShot(docker, buildDeleteContainer(backupId)).pipe(
                Effect.ignore
            )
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

        private validateVolumeName(
            name: string
        ): Effect.Effect<void, RuntimeInvalid> {
            return Effect.try({
                try: () => {
                    assertSafeVolumeName(name)
                },
                catch: (cause) =>
                    cause instanceof RuntimeInvalid
                        ? cause
                        : new RuntimeInvalid({
                              reason: `'${name}' is not a valid Docker volume name`,
                          }),
            })
        }

        private validateBackupId(
            id: string
        ): Effect.Effect<void, RuntimeInvalid> {
            return Effect.try({
                try: () => {
                    assertSafeBackupId(id)
                },
                catch: (cause) =>
                    cause instanceof RuntimeInvalid
                        ? cause
                        : new RuntimeInvalid({
                              reason: `'${id}' is not a valid backup id`,
                          }),
            })
        }
    }
}

/** A container's log tail, bounded so an error message stays a sentence. */
function tail(output: string): string {
    const trimmed = output.trim()
    if (trimmed === '') return 'the command exited without output'
    return trimmed.length > 800 ? `…${trimmed.slice(-800)}` : trimmed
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

function safeVolumeRemoteReasonOf(cause: unknown): string {
    return safeBackupRemoteError(reasonOf(cause))
}

function volumeCopyStateOf(
    metadata: VolumeBackupMetadata,
    kind: BackupDestinationKind
): BackupRemoteState {
    return kind === 'primary' ? metadata.remote : metadata.secondary
}

function withVolumeCopyState(
    metadata: VolumeBackupMetadata,
    kind: BackupDestinationKind,
    state: BackupRemoteState
): VolumeBackupMetadata {
    return kind === 'primary'
        ? { ...metadata, remote: state }
        : { ...metadata, secondary: state }
}

function failedVolumeRemoteState(reason: string): BackupRemoteState {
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

function volumeDestinationCopyMessage(
    id: string,
    metadata: VolumeBackupMetadata
): string {
    const describe = (label: string, state: BackupRemoteState): string => {
        if (state.status === 'not-configured') return `${label} not configured`
        if (state.status === 'ok') return `${label} verified`
        if (state.status === 'unverified')
            return `${label} uploaded but unverified${state.error === null ? '' : `: ${state.error}`}`
        return `${label} failed${state.error === null ? '' : `: ${state.error}`}`
    }
    return `Copied backup '${id}': ${describe('primary', metadata.remote)}; ${describe('secondary', metadata.secondary)}.`
}

/** A drill failure is already a safe sentence; keep it bounded. */
function safeDrillFailure(cause: unknown): string {
    const reason = reasonOf(cause).replace(/\s+/g, ' ').trim()
    if (reason === '') return 'the drill failed without a message'
    return reason.length > 600 ? `…${reason.slice(-600)}` : reason
}
