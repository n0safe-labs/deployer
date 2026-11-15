/**
 * Pure shaping for the maintenance settings page: which retention fields exist,
 * which of them anything actually enforces, and what Docker reports as on-disk.
 */

export type RetentionFieldId =
    | 'maxSuccessfulDeployments'
    | 'keepArtifacts'
    | 'autoCleanup'
    | 'cleanupSchedule'

export interface RetentionConfig {
    maxSuccessfulDeployments?: number
    keepArtifacts?: boolean
    autoCleanup?: boolean
    cleanupSchedule?: string
}

export interface RetentionRow {
    id: RetentionFieldId
    label: string
    value: string
    enforced: boolean
}

export const NOT_ENFORCED_LABEL = 'Not enforced yet'

/**
 * Fields a running cleanup job reads. Empty on purpose: `deploymentRetention` is
 * persisted on the service and resolved through the inheritance chain, but no
 * cleanup executor consumes it in `apps/api`. Add a field here only when one does,
 * otherwise the page would claim that toggling it prunes something.
 */
export const ENFORCED_RETENTION_FIELDS: readonly RetentionFieldId[] = []

const FIELD_ORDER: readonly RetentionFieldId[] = [
    'maxSuccessfulDeployments',
    'keepArtifacts',
    'autoCleanup',
    'cleanupSchedule',
]

const FIELD_LABELS: Record<RetentionFieldId, string> = {
    maxSuccessfulDeployments: 'Max successful deployments',
    keepArtifacts: 'Keep artifacts',
    autoCleanup: 'Auto cleanup',
    cleanupSchedule: 'Cleanup schedule',
}

function formatRetentionValue(
    id: RetentionFieldId,
    config: RetentionConfig
): string {
    switch (id) {
        case 'maxSuccessfulDeployments':
            return config.maxSuccessfulDeployments === undefined
                ? '—'
                : String(config.maxSuccessfulDeployments)
        case 'keepArtifacts':
            return config.keepArtifacts === undefined
                ? '—'
                : config.keepArtifacts
                  ? 'On'
                  : 'Off'
        case 'autoCleanup':
            return config.autoCleanup === undefined
                ? '—'
                : config.autoCleanup
                  ? 'On'
                  : 'Off'
        case 'cleanupSchedule':
            return config.cleanupSchedule?.trim() ? config.cleanupSchedule : '—'
    }
}

export function isRetentionFieldEnforced(
    field: RetentionFieldId,
    enforced: readonly RetentionFieldId[] = ENFORCED_RETENTION_FIELDS
): boolean {
    return enforced.includes(field)
}

export function retentionRows(
    config: RetentionConfig | null | undefined,
    enforced: readonly RetentionFieldId[] = ENFORCED_RETENTION_FIELDS
): RetentionRow[] {
    const value = config ?? {}
    return FIELD_ORDER.map((id) => ({
        id,
        label: FIELD_LABELS[id],
        value: formatRetentionValue(id, value),
        enforced: isRetentionFieldEnforced(id, enforced),
    }))
}

export interface DiskUsageInput {
    images: readonly { id: string; sizeBytes: number | null }[]
    volumes: readonly {
        sizeBytes: number | null
        usedByContainerIds: readonly string[]
    }[]
    containers: readonly { imageId: string | null }[]
}

export interface DiskUsage {
    imageCount: number
    imageBytes: number
    imagesWithoutSize: number
    volumeCount: number
    volumeBytes: number
    volumesWithoutSize: number
    unusedImageCount: number
    unusedImageBytes: number
    unusedVolumeCount: number
    unusedVolumeBytes: number
    reclaimableBytes: number
}

const sumBytes = (values: readonly (number | null)[]): number =>
    values.reduce<number>((total, value) => total + (value ?? 0), 0)

/**
 * What the runtime snapshot already reports. It has no filesystem total and no
 * build-cache figure, so those are never implied here.
 */
export function summarizeDiskUsage(input: DiskUsageInput): DiskUsage {
    const usedImageIds = new Set(
        input.containers
            .map((container) => container.imageId)
            .filter((id): id is string => id !== null)
    )
    const unusedImages = input.images.filter(
        (image) => !usedImageIds.has(image.id)
    )
    const unusedVolumes = input.volumes.filter(
        (volume) => volume.usedByContainerIds.length === 0
    )
    const unusedImageBytes = sumBytes(
        unusedImages.map((image) => image.sizeBytes)
    )
    const unusedVolumeBytes = sumBytes(
        unusedVolumes.map((volume) => volume.sizeBytes)
    )

    return {
        imageCount: input.images.length,
        imageBytes: sumBytes(input.images.map((image) => image.sizeBytes)),
        imagesWithoutSize: input.images.filter(
            (image) => image.sizeBytes === null
        ).length,
        volumeCount: input.volumes.length,
        volumeBytes: sumBytes(input.volumes.map((volume) => volume.sizeBytes)),
        volumesWithoutSize: input.volumes.filter(
            (volume) => volume.sizeBytes === null
        ).length,
        unusedImageCount: unusedImages.length,
        unusedImageBytes,
        unusedVolumeCount: unusedVolumes.length,
        unusedVolumeBytes,
        reclaimableBytes: unusedImageBytes + unusedVolumeBytes,
    }
}

const BYTE_UNITS = ['B', 'KB', 'MB', 'GB', 'TB'] as const

export function formatBytes(bytes: number): string {
    if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
    const exponent = Math.min(
        Math.floor(Math.log(bytes) / Math.log(1024)),
        BYTE_UNITS.length - 1
    )
    const value = bytes / 1024 ** exponent
    return `${exponent === 0 || value >= 100 ? value.toFixed(0) : value.toFixed(1)} ${BYTE_UNITS[exponent]}`
}
