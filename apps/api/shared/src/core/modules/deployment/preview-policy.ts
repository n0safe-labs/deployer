import {
    PROJECT_PREVIEW_POLICY_BOUNDS,
    PROJECT_PREVIEW_POLICY_DEFAULTS,
} from '@deployer/contracts-entities'

/**
 * PROJ-071: the ONE interpretation of the stored preview policy.
 *
 * `projects.settings` is a flat JSONB blob written section by section, so a
 * project may have neither key, one of them, or a value written before the
 * schema bounded it. The fleet enforces what this returns and the project API
 * shows what this returns, so the displayed and the enforced policy cannot
 * diverge (the old fleet fallback was 7 days / unlimited while the UI promised
 * 30 days / 10 previews).
 */
export type ResolvedPreviewPolicy = {
    /** Preview lifetime in days, the stored (or defaulted, clamped) setting. */
    autoCleanupDays: number
    /** Preview lifetime in hours, derived from `autoCleanupDays`. */
    ttlHours: number
    /** New previews allowed per project (`maxPreviewEnvironments`). */
    maxPreviews: number
}

function boundedInt(
    value: unknown,
    bounds: { readonly min: number; readonly max: number },
    fallback: number
): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
    return Math.min(bounds.max, Math.max(bounds.min, Math.round(value)))
}

export function resolvePreviewPolicy(settings: unknown): ResolvedPreviewPolicy {
    const blob =
        settings !== null && typeof settings === 'object'
            ? (settings as Record<string, unknown>)
            : {}
    const autoCleanupDays = boundedInt(
        blob['autoCleanupDays'],
        PROJECT_PREVIEW_POLICY_BOUNDS.autoCleanupDays,
        PROJECT_PREVIEW_POLICY_DEFAULTS.autoCleanupDays
    )
    return {
        autoCleanupDays,
        ttlHours: autoCleanupDays * 24,
        maxPreviews: boundedInt(
            blob['maxPreviewEnvironments'],
            PROJECT_PREVIEW_POLICY_BOUNDS.maxPreviewEnvironments,
            PROJECT_PREVIEW_POLICY_DEFAULTS.maxPreviewEnvironments
        ),
    }
}
