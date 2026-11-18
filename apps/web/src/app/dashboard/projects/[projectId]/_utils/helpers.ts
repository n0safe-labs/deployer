/**
 * Project Detail Page — Helper Utilities
 *
 * Generic utility functions extracted from the monolithic page.tsx.
 */

import { statusMeta, type StatusBadgeVariant } from '@/components/dashboard'
import { formatDateTime } from '@/lib/format/date'

/**
 * Format an ISO date string to a locale date string.
 */
export function formatDate(
    value: string | number | Date | null | undefined
): string {
    return formatDateTime(value, '')
}

/**
 * Return the first 8 characters of a string (for display IDs).
 */
export function shortId(value: string | null | undefined): string {
    if (!value) return ''
    return value.slice(0, 8)
}

/**
 * Map a service status string to a badge variant.
 *
 * SSOT: delegates to the semantic status matrix in `@/components/dashboard`
 * (statusMeta) so the two systems can never drift. Prefer the full
 * `StatusBadge` component (icon + dot + label) for new UI — this helper
 * exists only for call sites that need a plain variant string.
 */
export function statusBadgeVariant(
    status: string | null | undefined
): StatusBadgeVariant {
    return statusMeta(status).variant
}
