import { formatBytes, parseMemoryBytes } from '../../metering/quota.policy'

/**
 * C07 — the volume/build-artifact storage check.
 *
 * `maxStorageBytes` is the project ceiling; `defaultStorageLimit` is the
 * per-service ceiling the resource settings already carry. Both are enforced
 * BEFORE a runner starts the workload: the deploy is refused while the previous
 * version keeps serving, instead of filling the disk and failing the health gate.
 *
 * The numbers are measurements, not estimates. A `null` measurement means
 * "cannot decide" and is never read as zero: a deploy is allowed and the
 * metering screen says "Not reported". The one exception is a NEW volume with
 * no measurement yet: its configured service limit is reserved, so a project
 * cannot add an unbounded volume and only discover the overage after writing to
 * it.
 */
export type StorageQuotaInput = {
    /** Project-wide measured storage ceiling. */
    readonly projectLimitBytes: number | null
    /** Per-service measured storage ceiling (`defaultStorageLimit`). */
    readonly serviceLimitBytes: number | null
    /** Measured project storage; null when no source measured it. */
    readonly projectUsedBytes: number | null
    /** Measured service storage; null when no source measured it. */
    readonly serviceUsedBytes: number | null
    /** The build artifact this deploy would add, when the source reports it. */
    readonly artifactBytes: number | null
    /**
     * Bytes a new volume is expected to use. Null when no new volume is being
     * attached (the existing volume is reused) or its size is unknown.
     */
    readonly newVolumeBytes: number | null
}

export type StorageQuotaViolation = {
    readonly scope: 'project' | 'service'
    readonly requested: number
    readonly limit: number
    readonly reason: string
}

/**
 * The service storage ceiling when the project never saved
 * `defaultStorageLimit`. It matches the default the project resource screen has
 * always shown, so a saved 10 GiB value and an absent one mean the same thing.
 */
export const DEFAULT_SERVICE_STORAGE_LIMIT_BYTES = 10 * 1024 ** 3

/**
 * The service storage ceiling from the resource settings. An explicit value
 * wins; absent or unparseable uses the platform default (never "no cap").
 */
export function serviceStorageLimitBytes(
    settings: Readonly<Record<string, unknown>> | null | undefined
): number {
    return (
        parseMemoryBytes(settings?.defaultStorageLimit) ??
        DEFAULT_SERVICE_STORAGE_LIMIT_BYTES
    )
}

/** The first storage ceiling this deploy would cross, or null. */
export function evaluateStorageQuota(
    input: StorageQuotaInput
): StorageQuotaViolation | null {
    const artifactBytes = Math.max(0, input.artifactBytes ?? 0)
    const newVolumeBytes = Math.max(0, input.newVolumeBytes ?? 0)

    if (input.projectLimitBytes !== null && input.projectUsedBytes !== null) {
        const requested =
            input.projectUsedBytes + artifactBytes + newVolumeBytes
        if (requested > input.projectLimitBytes) {
            return {
                scope: 'project',
                requested,
                limit: input.projectLimitBytes,
                reason:
                    `This deploy would bring the project to ${formatBytes(requested)}, ` +
                    `above its ${formatBytes(input.projectLimitBytes)} storage quota ` +
                    `(${formatBytes(input.projectUsedBytes)} measured now). Remove unused ` +
                    'volumes or build artifacts, or ask an administrator to raise the quota.',
            }
        }
    }

    if (input.serviceLimitBytes !== null) {
        // A new volume with no measurement reserves its configured service cap;
        // an existing volume without a measurement is "cannot decide", never 0.
        const base =
            input.serviceUsedBytes ?? (input.newVolumeBytes !== null ? 0 : null)
        if (base !== null) {
            const requested = base + newVolumeBytes
            if (requested > input.serviceLimitBytes) {
                return {
                    scope: 'service',
                    requested,
                    limit: input.serviceLimitBytes,
                    reason:
                        `This service would store ${formatBytes(requested)}, above its ` +
                        `${formatBytes(input.serviceLimitBytes)} storage limit ` +
                        `(${formatBytes(base)} measured now). Remove unused volume data ` +
                        'or raise the service storage limit.',
                }
            }
        }
    }

    return null
}
