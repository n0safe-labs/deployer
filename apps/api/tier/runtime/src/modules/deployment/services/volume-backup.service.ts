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
    RuntimeInvalid,
    RuntimeNotFound,
} from '../../../core/runtime.errors'
import { ServiceVolumeAccessPort } from '../deployment.ports'

import {
    assertSafeBackupId,
    assertSafeVolumeName,
    BACKUP_VOLUME_NAME,
    backupFilename,
    buildBackupContainer,
    buildDeleteContainer,
    buildDownloadContainer,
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
    runningVolumeMountNames,
    toServiceVolume,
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
        DockerEngine | ServiceVolumeAccessPort
    >
    /** Backups recorded for this service, newest first. */
    readonly listBackups: (
        input: VolumeBackupAccessInput
    ) => Effect.Effect<
        ListServiceVolumeBackupsResult,
        unknown,
        DockerEngine | ServiceVolumeAccessPort
    >
    /** Compress one owned volume into the platform backup volume. */
    readonly createBackup: (
        input: CreateServiceVolumeBackupInput
    ) => Effect.Effect<
        VolumeBackupMetadata,
        unknown,
        DockerEngine | ServiceVolumeAccessPort
    >
    /** The archive as base64, for the dashboard's download. */
    readonly downloadBackup: (
        input: VolumeBackupAccessInput & { readonly backupId: string }
    ) => Effect.Effect<
        DownloadServiceVolumeBackupResult,
        unknown,
        DockerEngine | ServiceVolumeAccessPort
    >
    /** Extract a backup back into its volume; refuses without `confirm: true`. */
    readonly restoreBackup: (
        input: RestoreServiceVolumeBackupInput
    ) => Effect.Effect<
        RestoreServiceVolumeBackupResult,
        unknown,
        DockerEngine | ServiceVolumeAccessPort
    >
    readonly deleteBackup: (
        input: DeleteServiceVolumeBackupInput
    ) => Effect.Effect<
        { readonly success: boolean; readonly message: string },
        unknown,
        DockerEngine | ServiceVolumeAccessPort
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
                // A read must not create the platform volume. No volume means
                // no backups; the first createBackup prepares it.
                const exists = yield* docker.volumes
                    .inspect(BACKUP_VOLUME_NAME)
                    .pipe(
                        Effect.map(() => true),
                        Effect.catchTag('DockerNotFound', () =>
                            Effect.succeed(false)
                        )
                    )
                if (!exists) {
                    return { serviceId: input.serviceId, backups: [] }
                }

                const listed = yield* this.runOneShot(
                    docker,
                    buildListMetadataContainer()
                )
                if (listed.exitCode !== 0) {
                    return yield* new RuntimeConflict({
                        reason: `The backup volume could not be listed: ${tail(listed.output)}`,
                    })
                }

                const backups = parseBackupMetadataLines(listed.output)
                    .filter((backup) => backup.serviceId === input.serviceId)
                    .sort(
                        (left, right) =>
                            Date.parse(right.createdAt) -
                            Date.parse(left.createdAt)
                    )
                return { serviceId: input.serviceId, backups }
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

                const id = randomUUID()
                const createdAt = new Date().toISOString()
                const created = yield* this.runOneShot(
                    docker,
                    buildBackupContainer({
                        volumeName: input.volumeName,
                        backupId: id,
                    })
                )
                if (created.exitCode !== 0) {
                    yield* this.deleteArtifacts(docker, id)
                    return yield* new RuntimeConflict({
                        reason: `Backing up volume '${input.volumeName}' failed: ${tail(created.output)}`,
                    })
                }

                const sizeBytes = yield* this.statArchive(docker, id)
                if (sizeBytes === null) {
                    yield* this.deleteArtifacts(docker, id)
                    return yield* new RuntimeConflict({
                        reason: `The archive of volume '${input.volumeName}' was written but its size could not be read`,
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
                }
                const written = yield* this.runOneShot(
                    docker,
                    buildWriteMetadataContainer({
                        backupId: id,
                        metadata,
                    })
                )
                if (written.exitCode !== 0) {
                    yield* this.deleteArtifacts(docker, id)
                    return yield* new RuntimeConflict({
                        reason: `The backup was written but its metadata could not be recorded: ${tail(written.output)}`,
                    })
                }

                return metadata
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

                const metadata = yield* this.readMetadata(
                    docker,
                    input.serviceId,
                    input.backupId
                )
                if (metadata === null) {
                    return yield* new RuntimeNotFound({
                        reason: `Backup '${input.backupId}' was not found for this service`,
                    })
                }

                const sizeBytes = yield* this.statArchive(
                    docker,
                    input.backupId
                )
                if (sizeBytes === null) {
                    return yield* new RuntimeNotFound({
                        reason: `The archive for backup '${input.backupId}' is missing`,
                    })
                }
                if (sizeBytes > MAX_BACKUP_DOWNLOAD_BYTES) {
                    return yield* new RuntimeInvalid({
                        reason: `Backup '${input.backupId}' is ${String(sizeBytes)} bytes; downloads are limited to ${String(MAX_BACKUP_DOWNLOAD_BYTES)} bytes until object storage is added`,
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

                return {
                    backupId: input.backupId,
                    filename: backupFilename(metadata),
                    contentType: 'application/gzip' as const,
                    content,
                    sizeBytes,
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

                const metadata = yield* this.readMetadata(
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

                const sizeBytes = yield* this.statArchive(
                    docker,
                    input.backupId
                )
                if (sizeBytes === null) {
                    return yield* new RuntimeNotFound({
                        reason: `The archive for backup '${input.backupId}' is missing`,
                    })
                }

                const restored = yield* this.runOneShot(
                    docker,
                    buildRestoreContainer({
                        volumeName: metadata.volumeName,
                        backupId: input.backupId,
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

                const metadata = yield* this.readMetadata(
                    docker,
                    input.serviceId,
                    input.backupId
                )
                if (metadata === null) {
                    return yield* new RuntimeNotFound({
                        reason: `Backup '${input.backupId}' was not found for this service`,
                    })
                }

                const removed = yield* this.runOneShot(
                    docker,
                    buildDeleteContainer(input.backupId)
                )
                if (removed.exitCode !== 0) {
                    return yield* new RuntimeConflict({
                        reason: `Backup '${input.backupId}' could not be deleted: ${tail(removed.output)}`,
                    })
                }

                return {
                    success: true,
                    message: `Deleted backup '${input.backupId}' of volume '${metadata.volumeName}'`,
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

        private readMetadata(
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

        private statArchive(
            docker: DockerEngineShape,
            backupId: string
        ): Effect.Effect<number | null, unknown> {
            return Effect.gen({ self: this }, function* () {
                const result = yield* this.runOneShot(
                    docker,
                    buildStatContainer({ backupId })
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
