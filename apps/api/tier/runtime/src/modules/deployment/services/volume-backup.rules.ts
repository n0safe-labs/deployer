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
} from '../../../core/backup/backup-encryption.rules'
import { RuntimeInvalid } from '../../../core/runtime.errors'

import type Docker from 'dockerode'

/**
 * Local named-volume backups.
 *
 * A backup is a gzip tar of one service volume, written to the platform backup
 * volume `deployer-volume-backups` by a one-shot Alpine container. The source
 * volume is mounted READ-ONLY at `/source`; it is never the backup destination.
 *
 * Everything here is a pure decision (names, validation, container argv, metadata
 * parsing), so the service and its specs share exactly the bytes that reach the
 * engine. User input only ever arrives as a validated Docker volume name or a
 * generated UUID; no client string is interpolated into a shell.
 */

export const BACKUP_VOLUME_NAME = 'deployer-volume-backups'
export const BACKUP_IMAGE = 'alpine:3.20'

export const BACKUP_MOUNT_PATH = '/backups'
export const SOURCE_MOUNT_PATH = '/source'
export const RESTORE_TARGET_PATH = '/target'

/** The plaintext staging volume for one create/restore/drill; removed afterwards. */
export const VOLUME_BACKUP_SCRATCH_VOLUME_PREFIX =
    'deployer-volume-backup-scratch-'
/** The scratch target a drill extracts into; removed afterwards. */
export const VOLUME_RESTORE_DRILL_VOLUME_PREFIX =
    'deployer-volume-restore-drill-'

/** Base64 downloads travel through the JSON procedures; keep one reply bounded. */
export const MAX_BACKUP_DOWNLOAD_BYTES = 64 * 1024 * 1024

const VOLUME_NAME_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,254}$/
const BACKUP_ID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const DRILL_TOKEN_PATTERN = /^[a-z0-9]{8,24}$/

/** Docker's own volume-name grammar; a path, a flag or an empty string is refused. */
export function isSafeVolumeName(name: string): boolean {
    return VOLUME_NAME_PATTERN.test(name)
}

export function assertSafeVolumeName(name: string): void {
    if (!isSafeVolumeName(name)) {
        throw new RuntimeInvalid({
            reason: `'${name}' is not a valid Docker volume name`,
        })
    }
}

/** A backup id is always generated here; a path-like id is refused before it reaches a container. */
export function isSafeBackupId(id: string): boolean {
    return BACKUP_ID_PATTERN.test(id)
}

export function assertSafeBackupId(id: string): void {
    if (!isSafeBackupId(id)) {
        throw new RuntimeInvalid({
            reason: `'${id}' is not a valid backup id`,
        })
    }
}

export function backupArchivePath(id: string): string {
    assertSafeBackupId(id)
    return `${BACKUP_MOUNT_PATH}/${id}.tar.gz`
}

export function backupMetadataPath(id: string): string {
    assertSafeBackupId(id)
    return `${BACKUP_MOUNT_PATH}/${id}.json`
}

/** A generated scratch volume for plaintext staging; never the platform backup volume. */
export function volumeBackupScratchVolume(token: string): string {
    if (!DRILL_TOKEN_PATTERN.test(token)) {
        throw new RuntimeInvalid({
            reason: `'${token}' is not a valid scratch-volume token`,
        })
    }
    return `${VOLUME_BACKUP_SCRATCH_VOLUME_PREFIX}${token}`
}

/** A generated scratch target volume for a drill; the live volume is never mounted. */
export function volumeRestoreDrillVolume(token: string): string {
    if (!DRILL_TOKEN_PATTERN.test(token)) {
        throw new RuntimeInvalid({
            reason: `'${token}' is not a valid restore-drill token`,
        })
    }
    return `${VOLUME_RESTORE_DRILL_VOLUME_PREFIX}${token}`
}

export const volumeBackupStatusSchema = z.enum([
    'creating',
    'completed',
    'failed',
])
export type VolumeBackupStatus = z.output<typeof volumeBackupStatusSchema>

export const volumeBackupMetadataSchema = z.object({
    id: z.string(),
    volumeName: z.string(),
    serviceId: z.string(),
    environment: z.string().nullable(),
    sizeBytes: z.number().int().nonnegative(),
    createdAt: z.string(),
    status: volumeBackupStatusSchema,
    /** Encryption marker; the key itself is never in the sidecar. */
    encryption: backupEncryptionSidecarSchema.default(
        unencryptedBackupEncryptionSidecar()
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
export type VolumeBackupMetadata = z.output<typeof volumeBackupMetadataSchema>
export type VolumeBackupRemoteState = BackupRemoteState

export const volumeBackupMetadataLineSchema = volumeBackupMetadataSchema

/** One sidecar per backup; `find` prints one per line, so a corrupt line is skipped. */
export function parseBackupMetadataLines(
    output: string,
    source: 'local' | 'remote' = 'local'
): VolumeBackupMetadata[] {
    const entries: VolumeBackupMetadata[] = []
    for (const line of output.split('\n')) {
        const trimmed = line.trim()
        if (trimmed === '') continue
        const parsed = volumeBackupMetadataSchema.safeParse({
            ...safeObject(safeJsonParse(trimmed)),
            source,
        })
        if (parsed.success) entries.push(parsed.data)
    }
    return entries
}

export function parseBackupMetadata(
    output: string,
    source: 'local' | 'remote' = 'local'
): VolumeBackupMetadata | null {
    const parsed = volumeBackupMetadataSchema.safeParse({
        ...safeObject(safeJsonParse(output.trim())),
        source,
    })
    return parsed.success ? parsed.data : null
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

/** `find … | wc -l` prints one non-negative integer; the last line is read. */
export function parseVolumeDrillFileCount(output: string): number | null {
    const lines = output
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line !== '')
    const last = lines.at(-1)
    if (last === undefined || !/^\d+$/.test(last)) return null
    const value = Number(last)
    return Number.isSafeInteger(value) ? value : null
}

// ─── Ownership ──────────────────────────────────────────────────────────────

export type ServiceVolume = {
    readonly name: string
    readonly driver: string | null
    readonly createdAt: string | null
    readonly sizeBytes: number | null
    readonly environment: string | null
    readonly ownership: 'name' | 'label'
    /** `null` when the running containers could not be listed. */
    readonly inUse: boolean | null
}

type VolumeLike = {
    readonly Name?: string | undefined
    readonly Driver?: string | undefined
    readonly CreatedAt?: string | undefined
    readonly Labels?: Record<string, string> | undefined
    readonly UsageData?: { readonly Size?: number | undefined } | undefined
}

/**
 * The three names a service volume can have today:
 *
 *  - `deployer-storage-<serviceId>-<environment>` — the swarm runner's stable volume;
 *  - `deployer-storage-<serviceId12>-<environment>` — the containerized local provider;
 *  - anything explicitly labelled `deployer.service_id=<id>`.
 *
 * An explicit label wins, including when it names a DIFFERENT service: a name that
 * happens to match is not proof of ownership. `null` means "not safely ours".
 */
export function serviceVolumeIdentity(
    volume: VolumeLike,
    serviceId: string
): {
    readonly ownership: 'name' | 'label'
    readonly environment: string | null
} | null {
    const name = volume.Name
    if (!name || !isSafeVolumeName(name)) return null

    const labelServiceId = volume.Labels?.['deployer.service_id']
    if (labelServiceId !== undefined && labelServiceId !== '') {
        if (labelServiceId !== serviceId) return null
        return {
            ownership: 'label',
            environment:
                environmentFromSummary(volume) ??
                environmentFromName(name, serviceId),
        }
    }

    const exact = `deployer-storage-${serviceId}`
    if (name === exact) {
        return { ownership: 'name', environment: null }
    }

    for (const prefix of [
        `deployer-storage-${serviceId}-`,
        `deployer-storage-${serviceId.slice(0, 12)}-`,
    ]) {
        if (name.startsWith(prefix) && name.length > prefix.length) {
            return {
                ownership: 'name',
                environment: name.slice(prefix.length),
            }
        }
    }

    return null
}

function environmentFromSummary(volume: VolumeLike): string | null {
    const environment = volume.Labels?.['deployer.environment']
    return environment && environment.trim() !== '' ? environment : null
}

function environmentFromName(name: string, serviceId: string): string | null {
    for (const prefix of [
        `deployer-storage-${serviceId}-`,
        `deployer-storage-${serviceId.slice(0, 12)}-`,
    ]) {
        if (name.startsWith(prefix) && name.length > prefix.length) {
            return name.slice(prefix.length)
        }
    }
    return null
}

export function toServiceVolume(
    volume: VolumeLike,
    serviceId: string,
    runningContainerMounts: ReadonlySet<string> | null
): ServiceVolume | null {
    const identity = serviceVolumeIdentity(volume, serviceId)
    if (identity === null || !volume.Name) return null
    return {
        name: volume.Name,
        driver: volume.Driver ?? null,
        createdAt: volume.CreatedAt ?? null,
        sizeBytes:
            typeof volume.UsageData?.Size === 'number'
                ? volume.UsageData.Size
                : null,
        environment: identity.environment,
        ownership: identity.ownership,
        inUse:
            runningContainerMounts === null
                ? null
                : runningContainerMounts.has(volume.Name),
    }
}

export function runningVolumeMountNames(
    containers: readonly {
        readonly Mounts?:
            | readonly {
                  readonly Type?: string | undefined
                  readonly Name?: string | undefined
              }[]
            | null
            | undefined
    }[]
): Set<string> {
    const names = new Set<string>()
    for (const container of containers) {
        for (const mount of container.Mounts ?? []) {
            if (mount.Type === 'volume' && mount.Name) names.add(mount.Name)
        }
    }
    return names
}

/** The running containers that mount `volumeName`, for a refusal that names them. */
export function containersMountingVolume(
    containers: readonly {
        readonly Id?: string | undefined
        readonly Names?: readonly string[] | null | undefined
        readonly Mounts?:
            | readonly {
                  readonly Type?: string | undefined
                  readonly Name?: string | undefined
              }[]
            | null
            | undefined
    }[],
    volumeName: string
): string[] {
    return containers.flatMap((container) => {
        const mounts = container.Mounts?.some(
            (mount) => mount.Type === 'volume' && mount.Name === volumeName
        )
        if (mounts !== true) return []
        const name = container.Names?.[0]?.replace(/^\//, '') ?? container.Id
        return name ? [name] : []
    })
}

// ─── One-shot container argv ────────────────────────────────────────────────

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

function oneShot(
    operation: string,
    backupId: string | null,
    command: string[],
    mounts: Docker.MountSettings[],
    environment?: string[]
): CreateContainerOptions {
    const suffix = backupId === null ? '' : `-${backupId.slice(0, 8)}`
    return {
        Image: BACKUP_IMAGE,
        name: `deployer-volume-backup-${operation}${suffix}-${Date.now().toString(36)}`,
        Cmd: command,
        Labels: {
            'deployer.command': 'volume-backup',
            'deployer.volume_backup_operation': operation,
            ...(backupId === null
                ? {}
                : { 'deployer.volume_backup_id': backupId }),
        },
        ...(environment === undefined ? {} : { Env: environment }),
        HostConfig: {
            AutoRemove: false,
            // A backup needs the mounted volumes and nothing else. Never join the
            // workload overlay, where a hostile service could answer DNS.
            NetworkMode: 'none',
            Mounts: mounts,
        },
        Tty: false,
    }
}

/** `tar czf /backups/<id>.tar.gz -C /source .` — argv, never a shell string. */
export function buildBackupContainer(input: {
    readonly volumeName: string
    readonly backupId: string
    /** A scratch volume keeps plaintext out of the platform backup volume. */
    readonly archiveVolume?: string
}): CreateContainerOptions {
    assertSafeVolumeName(input.volumeName)
    assertSafeBackupId(input.backupId)
    return oneShot(
        'create',
        input.backupId,
        [
            'tar',
            'czf',
            backupArchivePath(input.backupId),
            '-C',
            SOURCE_MOUNT_PATH,
            '.',
        ],
        [
            mount(input.volumeName, SOURCE_MOUNT_PATH, true),
            mount(
                input.archiveVolume ?? BACKUP_VOLUME_NAME,
                BACKUP_MOUNT_PATH,
                false
            ),
        ]
    )
}

/** `tar xzf /backups/<id>.tar.gz -C /target` — argv, never a shell string. */
export function buildRestoreContainer(input: {
    readonly volumeName: string
    readonly backupId: string
    /** Defaults to the platform backup volume; a decrypt stages a scratch one. */
    readonly archiveVolume?: string
    /** Defaults to the live volume; a drill passes a generated scratch target. */
    readonly targetVolume?: string
}): CreateContainerOptions {
    assertSafeVolumeName(input.volumeName)
    assertSafeBackupId(input.backupId)
    return oneShot(
        'restore',
        input.backupId,
        [
            'tar',
            'xzf',
            backupArchivePath(input.backupId),
            '-C',
            RESTORE_TARGET_PATH,
        ],
        [
            mount(
                input.archiveVolume ?? BACKUP_VOLUME_NAME,
                BACKUP_MOUNT_PATH,
                true
            ),
            mount(
                input.targetVolume ?? input.volumeName,
                RESTORE_TARGET_PATH,
                false
            ),
        ]
    )
}

export function buildDownloadContainer(
    backupId: string,
    archiveVolume: string = BACKUP_VOLUME_NAME
): CreateContainerOptions {
    assertSafeBackupId(backupId)
    return oneShot(
        'download',
        backupId,
        ['base64', backupArchivePath(backupId)],
        [mount(archiveVolume, BACKUP_MOUNT_PATH, true)]
    )
}

/**
 * A short-lived writer container. The archive bytes are streamed to
 * `base64 -d` over `exec` stdin, never through the container environment: a
 * multi-megabyte tar would exceed the kernel's argv/env limit.
 */
export function buildArchiveWriterContainer(input: {
    readonly backupId: string
    readonly archiveVolume?: string
}): CreateContainerOptions {
    assertSafeBackupId(input.backupId)
    return oneShot(
        'write-archive',
        input.backupId,
        ['sleep', '3600'],
        [
            mount(
                input.archiveVolume ?? BACKUP_VOLUME_NAME,
                BACKUP_MOUNT_PATH,
                false
            ),
        ]
    )
}

export function buildDeleteContainer(backupId: string): CreateContainerOptions {
    assertSafeBackupId(backupId)
    return oneShot(
        'delete',
        backupId,
        ['rm', '-f', backupArchivePath(backupId), backupMetadataPath(backupId)],
        [mount(BACKUP_VOLUME_NAME, BACKUP_MOUNT_PATH, false)]
    )
}

export function buildReadMetadataContainer(
    backupId: string
): CreateContainerOptions {
    assertSafeBackupId(backupId)
    return oneShot(
        'read-metadata',
        backupId,
        ['cat', backupMetadataPath(backupId)],
        [mount(BACKUP_VOLUME_NAME, BACKUP_MOUNT_PATH, true)]
    )
}

/**
 * One sidecar per backup, each on its own line. `find` is a binary, not a shell:
 * the argv is fixed and there is nothing client-supplied to interpolate.
 */
export function buildListMetadataContainer(): CreateContainerOptions {
    return oneShot(
        'list-metadata',
        null,
        [
            'find',
            BACKUP_MOUNT_PATH,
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
        [mount(BACKUP_VOLUME_NAME, BACKUP_MOUNT_PATH, true)]
    )
}

export function buildStatContainer(input: {
    readonly backupId: string
    readonly archiveVolume?: string
}): CreateContainerOptions {
    assertSafeBackupId(input.backupId)
    return oneShot(
        'stat',
        input.backupId,
        ['stat', '-c', '%s', backupArchivePath(input.backupId)],
        [
            mount(
                input.archiveVolume ?? BACKUP_VOLUME_NAME,
                BACKUP_MOUNT_PATH,
                true
            ),
        ]
    )
}

/**
 * A drill's sanity check: the gzip/tar stream is read end-to-end, then the
 * extracted scratch target is counted. Both mounts are read-only.
 */
export function buildDrillVerifyContainer(input: {
    readonly backupId: string
    readonly archiveVolume: string
    readonly targetVolume: string
}): CreateContainerOptions {
    assertSafeBackupId(input.backupId)
    assertSafeVolumeName(input.targetVolume)
    return oneShot(
        'drill-verify',
        input.backupId,
        [
            'sh',
            '-c',
            'tar tzf "/backups/$1.tar.gz" > /dev/null && find /target -type f | wc -l',
            'drill-verify',
            input.backupId,
        ],
        [
            mount(input.archiveVolume, BACKUP_MOUNT_PATH, true),
            mount(input.targetVolume, RESTORE_TARGET_PATH, true),
        ]
    )
}

/**
 * Writes the sidecar. The only script in this file: a redirect is the one thing
 * argv cannot express. The script is a constant and the two values it expands are
 * a generated UUID (`$1`) and our own JSON (`$METADATA_JSON`).
 */
export function buildWriteMetadataContainer(input: {
    readonly backupId: string
    readonly metadata: VolumeBackupMetadata
}): CreateContainerOptions {
    assertSafeBackupId(input.backupId)
    return oneShot(
        'write-metadata',
        input.backupId,
        [
            'sh',
            '-c',
            'printf "%s" "$METADATA_JSON" > "/backups/$1.json"',
            'write-metadata',
            input.backupId,
        ],
        [mount(BACKUP_VOLUME_NAME, BACKUP_MOUNT_PATH, false)],
        [`METADATA_JSON=${JSON.stringify(input.metadata)}`]
    )
}

/** The download name: the volume name is safe, and the id keeps two same-day backups apart. */
export function backupFilename(metadata: VolumeBackupMetadata): string {
    return `${metadata.volumeName.slice(0, 80)}-${metadata.id.slice(0, 8)}.tar.gz`
}
