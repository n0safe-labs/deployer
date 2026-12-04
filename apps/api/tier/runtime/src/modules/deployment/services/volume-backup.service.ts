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
    notConfiguredRemote,
    type BackupDestinationStatus,
    type BackupDrillResult,
    type BackupEncryptionStatus,
} from '@deployer/runtime-contracts'

import {
    safeBackupRemoteError,
    volumeBackupListPrefix,
    volumeBackupObjectKeys,
} from '../../../core/backup/backup-destination.rules'
import { BackupDestination } from '../../../core/backup/backup-destination.service'
import { unencryptedBackupEncryptionSidecar } from '../../../core/backup/backup-encryption.rules'
import { BackupEncryption } from '../../../core/backup/backup-encryption.service'
import {
    RuntimeConflict,
    RuntimeInvalid,
    RuntimeNotFound,
} from '../../../core/runtime.errors'
import { ServiceVolumeAccessPort } from '../deployment.ports'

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
    buildRestoreContainer,
    buildStatContainer,
    buildWriteMetadataContainer,
    containersMountingVolume,
    MAX_BACKUP_DOWNLOAD_BYTES,
    parseBackupMetadata,
    parseBackupMetadataLines,
    parseSizeBytes,
    parseVolumeDrillFileCount,
    runningVolumeMountNames,
    toServiceVolume,
    volumeBackupScratchVolume,
    volumeRestoreDrillVolume,
    type ServiceVolume,
    type VolumeBackupMetadata,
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
    /** Whether NEW archives are encrypted; existing rows carry their own state. */
    readonly encryption: BackupEncryptionStatus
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
 * `deployer-volume-backups`; nothing is written into the source volume. S3 is a
 * follow-up, not a hidden dependency.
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
                const destinationStatus = yield* destination.status()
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
                const remote = yield* this.listRemoteBackups(
                    destinationStatus,
                    input.serviceId
                )
                const byId = new Map<string, VolumeBackupMetadata>()
                for (const backup of remote) byId.set(backup.id, backup)
                for (const backup of local) byId.set(backup.id, backup)
                return {
                    serviceId: input.serviceId,
                    backups: [...byId.values()].sort(
                        (left, right) =>
                            Date.parse(right.createdAt) -
                            Date.parse(left.createdAt)
                    ),
                    destination: destinationStatus,
                    encryption: encryptionStatus,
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
                        remote: notConfiguredRemote(),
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
                    return yield* this.publishToDestination(docker, metadata)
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

                let sizeBytes = yield* this.statArchive(docker, input.backupId)
                if (sizeBytes === null) {
                    // Restore a remote-only backup by materialising exactly the
                    // bytes the destination holds, then extracting them. The
                    // sidecar has no SHA-256 today, so the upload metadata on
                    // the object is the strongest proof available.
                    const remote = yield* this.fetchRemoteArchive(
                        metadata,
                        'restore'
                    )
                    if (remote === null) {
                        return yield* new RuntimeNotFound({
                            reason: `The archive for backup '${input.backupId}' is missing locally and at the destination`,
                        })
                    }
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
                            ? `Copied backup '${input.backupId}' to ${backup.remote.destination ?? 'the destination'}`
                            : backup.remote.status === 'unverified'
                              ? `Uploaded backup '${input.backupId}', but it could not be verified: ${backup.remote.error ?? 'the destination did not confirm the checksum'}`
                              : `The copy of backup '${input.backupId}' failed: ${backup.remote.error ?? 'unknown destination error'}`,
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
                const status = yield* destination.status()
                if (!status.configured) return null
                const keys = volumeBackupObjectKeys(serviceId, backupId)
                const object = yield* destination
                    .download(keys.metadataKey)
                    .pipe(
                        Effect.catch((cause) =>
                            Effect.logWarning(
                                `The remote sidecar for volume backup '${backupId}' could not be read: ${safeBackupRemoteError(cause)}`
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
                    ? parsed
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

        private listRemoteBackups(
            status: BackupDestinationStatus,
            serviceId: string
        ): Effect.Effect<VolumeBackupMetadata[], unknown, BackupDestination> {
            if (!status.configured) return Effect.succeed([])
            return Effect.gen({ self: this }, function* () {
                const destination = yield* BackupDestination
                const objects = yield* destination
                    .list(volumeBackupListPrefix(serviceId))
                    .pipe(
                        Effect.catch((cause) =>
                            Effect.logWarning(
                                `The off-host volume backup list could not be read: ${safeBackupRemoteError(cause)}`
                            ).pipe(Effect.as([]))
                        )
                    )
                const backups: VolumeBackupMetadata[] = []
                for (const object of objects) {
                    if (!object.key.endsWith('.json')) continue
                    const sidecar = yield* destination
                        .download(object.key)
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
                                .archiveKey
                        )
                        .pipe(Effect.catch(() => Effect.succeed(null)))
                    if (archive === null) continue
                    backups.push(metadata)
                }
                return backups
            })
        }

        /** Best effort: the local backup remains successful on any remote failure. */
        private publishToDestination(
            docker: DockerEngineShape,
            metadata: VolumeBackupMetadata
        ): Effect.Effect<
            VolumeBackupMetadata,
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
                if (!status.configured) return metadata

                const attempt = Effect.gen({ self: this }, function* () {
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
                    const sha = yield* Effect.tryPromise({
                        try: () => sha256Hex(body),
                        catch: (cause) =>
                            new RuntimeConflict({
                                reason: `The local archive could not be checksummed: ${safeBackupRemoteError(cause)}`,
                            }),
                    })
                    const keys = volumeBackupObjectKeys(
                        metadata.serviceId,
                        metadata.id
                    )
                    const upload = yield* destination.upload({
                        key: keys.archiveKey,
                        body,
                        sha256: sha,
                        contentType: 'application/gzip',
                        metadata: {
                            'backup-id': metadata.id,
                            'backup-kind': 'service-volume',
                            'service-id': metadata.serviceId,
                        },
                    })
                    const updated: VolumeBackupMetadata = {
                        ...metadata,
                        remote: {
                            status: upload.verification.status,
                            destination: upload.destination,
                            objectKey: upload.objectKey,
                            uploadedAt: upload.uploadedAt,
                            sizeBytes: upload.sizeBytes,
                            etag: upload.etag,
                            error: upload.verification.reason,
                        },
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
                            'backup-kind': 'service-volume',
                            'service-id': metadata.serviceId,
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
            metadata: VolumeBackupMetadata,
            reason: string
        ): Effect.Effect<VolumeBackupMetadata, unknown> {
            const failed: VolumeBackupMetadata = {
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

        private fetchRemoteArchive(
            metadata: VolumeBackupMetadata,
            mode: 'download' | 'restore' = 'download'
        ): Effect.Effect<
            { readonly content: string; readonly sizeBytes: number } | null,
            unknown,
            BackupDestination
        > {
            return Effect.gen({ self: this }, function* () {
                const destination = yield* BackupDestination
                const status = yield* destination.status()
                if (!status.configured) return null
                const keys = volumeBackupObjectKeys(
                    metadata.serviceId,
                    metadata.id
                )
                const head = yield* destination
                    .head(keys.archiveKey)
                    .pipe(
                        Effect.catch((cause) =>
                            Effect.logWarning(
                                `The remote archive for volume backup '${metadata.id}' could not be inspected: ${safeBackupRemoteError(cause)}`
                            ).pipe(Effect.as(null))
                        )
                    )
                if (head === null) return null
                if (
                    head.sizeBytes !== null &&
                    head.sizeBytes > MAX_BACKUP_DOWNLOAD_BYTES
                ) {
                    return yield* new RuntimeInvalid({
                        reason: `The remote archive for backup '${metadata.id}' is ${String(head.sizeBytes)} bytes; it exceeds the ${String(MAX_BACKUP_DOWNLOAD_BYTES)}-byte transfer limit`,
                    })
                }
                if (mode === 'restore' && head.sha256 === null) {
                    return yield* new RuntimeConflict({
                        reason: `The remote archive for backup '${metadata.id}' has no recorded SHA-256; refusing to restore an unverified archive`,
                    })
                }
                const object = yield* destination
                    .download(keys.archiveKey)
                    .pipe(
                        Effect.catch((cause) =>
                            Effect.fail(
                                new RuntimeConflict({
                                    reason: `The remote archive for backup '${metadata.id}' could not be downloaded: ${safeBackupRemoteError(cause)}`,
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
                        reason: `The remote archive for backup '${metadata.id}' is ${String(object.byteLength)} bytes but HEAD reported ${String(head.sizeBytes)}`,
                    })
                }
                const sha = yield* Effect.tryPromise({
                    try: () => sha256Hex(object),
                    catch: (cause) =>
                        new RuntimeConflict({
                            reason: `The remote archive could not be checksummed: ${safeBackupRemoteError(cause)}`,
                        }),
                })
                if (head.sha256 !== null && head.sha256 !== sha) {
                    return yield* new RuntimeConflict({
                        reason: `The remote archive for backup '${metadata.id}' does not match the SHA-256 recorded on upload; refusing to use a corrupt archive`,
                    })
                }
                return {
                    content: Buffer.from(object).toString('base64'),
                    sizeBytes: object.byteLength,
                }
            })
        }

        private deleteRemoteBackup(
            metadata: VolumeBackupMetadata
        ): Effect.Effect<void, unknown, BackupDestination> {
            return Effect.gen({ self: this }, function* () {
                const destination = yield* BackupDestination
                const status = yield* destination.status()
                if (!status.configured) return
                const keys = volumeBackupObjectKeys(
                    metadata.serviceId,
                    metadata.id
                )
                yield* destination.delete(keys.archiveKey).pipe(Effect.ignore)
                yield* destination.delete(keys.metadataKey).pipe(Effect.ignore)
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
                const status = yield* destination.status()
                if (
                    status.configured &&
                    metadata.remote.status !== 'not-configured'
                ) {
                    yield* Effect.gen({ self: this }, function* () {
                        const keys = volumeBackupObjectKeys(
                            metadata.serviceId,
                            metadata.id
                        )
                        const sidecar = new TextEncoder().encode(
                            JSON.stringify(updated)
                        )
                        const sha = yield* Effect.tryPromise({
                            try: () => sha256Hex(sidecar),
                            catch: (cause) =>
                                new RuntimeConflict({
                                    reason: `The drill sidecar could not be checksummed: ${safeBackupRemoteError(cause)}`,
                                }),
                        })
                        yield* destination.upload({
                            key: keys.metadataKey,
                            body: sidecar,
                            sha256: sha,
                            contentType: 'application/json',
                            metadata: {
                                'backup-id': metadata.id,
                                'backup-kind': 'service-volume',
                                'service-id': metadata.serviceId,
                            },
                        })
                    }).pipe(
                        Effect.catch((cause) =>
                            Effect.logWarning(
                                `The remote drill history for backup '${metadata.id}' could not be written: ${safeBackupRemoteError(cause)}`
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

/** A drill failure is already a safe sentence; keep it bounded. */
function safeDrillFailure(cause: unknown): string {
    const reason = reasonOf(cause).replace(/\s+/g, ' ').trim()
    if (reason === '') return 'the drill failed without a message'
    return reason.length > 600 ? `…${reason.slice(-600)}` : reason
}
