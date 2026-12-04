import z from 'zod/v4'

/**
 * FEAT-069: per-service auto-update for a prebuilt container image.
 *
 * The policy lives in `services.builderConfig.autoUpdate`. It is deliberately
 * DISABLED by default and refuses an interval shorter than five minutes: a
 * registry check is a network call, and a tight loop would hammer both the
 * registry and the runtime. A service whose source is not a prebuilt image can
 * still store the policy; the runtime reports it `unsupported` and never
 * deploys anything else from it.
 */

/** The smallest interval a saved policy may request. */
export const IMAGE_AUTO_UPDATE_MIN_INTERVAL_SECONDS = 300
/** A day is enough; a longer window is indistinguishable from "off". */
export const IMAGE_AUTO_UPDATE_MAX_INTERVAL_SECONDS = 86_400
/** Checked hourly unless the operator chooses otherwise. */
export const IMAGE_AUTO_UPDATE_DEFAULT_INTERVAL_SECONDS = 3_600

export const imageAutoUpdateActionSchema = z.enum([
    'updated',
    'unchanged',
    'failed',
    'unsupported',
])
export type ImageAutoUpdateAction = z.output<typeof imageAutoUpdateActionSchema>

export const imageAutoUpdatePolicySchema = z
    .object({
        enabled: z.boolean().default(false),
        intervalSeconds: z
            .int()
            .min(IMAGE_AUTO_UPDATE_MIN_INTERVAL_SECONDS)
            .max(IMAGE_AUTO_UPDATE_MAX_INTERVAL_SECONDS)
            .default(IMAGE_AUTO_UPDATE_DEFAULT_INTERVAL_SECONDS),
    })
    .strict()
export type ImageAutoUpdatePolicy = z.output<typeof imageAutoUpdatePolicySchema>

function clampInterval(value: unknown): number {
    const parsed =
        typeof value === 'number' && Number.isFinite(value)
            ? Math.trunc(value)
            : IMAGE_AUTO_UPDATE_DEFAULT_INTERVAL_SECONDS
    return Math.min(
        IMAGE_AUTO_UPDATE_MAX_INTERVAL_SECONDS,
        Math.max(IMAGE_AUTO_UPDATE_MIN_INTERVAL_SECONDS, parsed)
    )
}

/**
 * The stored policy normalized for the runtime and the screen.
 *
 * A complete valid object is used as-is. A hand-edited interval outside the
 * bounds is clamped instead of quietly disabling an operator's explicit
 * `enabled: true`; only a non-boolean/absent `enabled` is treated as off.
 */
export function normalizeImageAutoUpdatePolicy(
    value: unknown
): ImageAutoUpdatePolicy {
    const parsed = imageAutoUpdatePolicySchema.safeParse(value)
    if (parsed.success) return parsed.data
    const stored =
        typeof value === 'object' && value !== null && !Array.isArray(value)
            ? (value as Record<string, unknown>)
            : {}
    return {
        enabled: stored.enabled === true,
        intervalSeconds: clampInterval(stored.intervalSeconds),
    }
}

/**
 * What the last check recorded on the service (and on the deployment it
 * compared against). `lastDigest` is the digest the configured TAG resolved to
 * at that check; a failed registry read leaves it at the last known value and
 * records `failed` — it is never reported as `unchanged`.
 */
export const imageAutoUpdateStatusSchema = z.object({
    lastCheckedAt: z.string().nullable(),
    lastDigest: z.string().nullable(),
    lastAction: imageAutoUpdateActionSchema.nullable(),
    reason: z.string().nullable(),
})
export type ImageAutoUpdateStatus = z.output<typeof imageAutoUpdateStatusSchema>

/** The saved provider ids whose source is a prebuilt container image. */
export const PREBUILT_IMAGE_PROVIDER_IDS = [
    'container-registry',
    'artifact-bundle',
] as const

/**
 * The image a service deploys without building, or null when its source is a
 * repository (or nothing deployable).
 *
 * Kept in step with `resolveSource` in the runtime: `container-registry` and
 * `artifact-bundle` are image providers, and `manual` treats a saved `image`
 * as a custom prebuilt image. A git provider that merely carries an optional
 * fallback `image` is NOT an image service — auto-update must not deploy the
 * fallback instead of the repository.
 */
export function prebuiltImageOf(service: {
    readonly providerId?: string | null
    readonly providerConfig?: Record<string, unknown> | null
}): string | null {
    const image = service.providerConfig?.image
    if (typeof image !== 'string' || image.trim() === '') return null

    const providerId = service.providerId ?? null
    const isImageProvider =
        providerId === 'manual' ||
        (PREBUILT_IMAGE_PROVIDER_IDS as readonly string[]).includes(
            providerId ?? ''
        )
    return isImageProvider ? image.trim() : null
}
