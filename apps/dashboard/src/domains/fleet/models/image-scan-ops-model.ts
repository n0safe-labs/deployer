import {
    IMAGE_SCAN_UNAVAILABLE_CODE,
    type FleetImageScanPolicy,
    type FleetImageScanRollup,
    type FleetUpdateImageScanPolicyInput,
    type ImageScanUnavailablePayload,
} from '@deployer/bff-contracts'

/** Pure helpers for the fleet scan rollup, policy form and event retention form. */

export type ScanUnavailableInfo = {
    readonly dependency: ImageScanUnavailablePayload['dependency']
    readonly reason: string
}

const DEPENDENCIES: readonly ImageScanUnavailablePayload['dependency'][] = [
    'scan-tables',
    'runtime',
    'docker',
    'scanner-image',
]

export function imageScanUnavailableInfo(
    error: unknown
): ScanUnavailableInfo | null {
    if (typeof error !== 'object' || error === null) return null
    const candidate = error as {
        code?: unknown
        data?: {
            dependency?: unknown
            reason?: unknown
            code?: unknown
        } | null
    }
    const code = candidate.code ?? candidate.data?.code
    if (code !== IMAGE_SCAN_UNAVAILABLE_CODE) return null
    const dependency = candidate.data?.dependency
    const reason = candidate.data?.reason
    if (
        typeof dependency !== 'string' ||
        !DEPENDENCIES.includes(
            dependency as ImageScanUnavailablePayload['dependency']
        ) ||
        typeof reason !== 'string'
    ) {
        return null
    }
    return {
        dependency: dependency as ImageScanUnavailablePayload['dependency'],
        reason,
    }
}

export function scanRollupHasCleanCaveat(
    rollup: FleetImageScanRollup
): boolean {
    return rollup.totals.unscanned > 0 || rollup.totals.unavailable > 0
}

// ─── Bounded integer fields ─────────────────────────────────────────────────

export function parseBoundedInt(
    text: string,
    min: number,
    max: number
): number | null {
    const trimmed = text.trim()
    if (!/^\d+$/.test(trimmed)) return null
    const value = Number(trimmed)
    if (!Number.isSafeInteger(value) || value < min || value > max) return null
    return value
}

export const EVENT_RETENTION_RANGE = { min: 1, max: 365 } as const

export function parseEventRetentionDays(text: string): number | null {
    return parseBoundedInt(
        text,
        EVENT_RETENTION_RANGE.min,
        EVENT_RETENTION_RANGE.max
    )
}

export function eventRetentionError(text: string): string | undefined {
    if (parseEventRetentionDays(text) !== null) return undefined
    return 'Enter a whole number of days from 1 to 365.'
}

export const SCAN_POLICY_LIMITS = {
    rescanMaxAgeHours: { min: 1, max: 8760 },
    historyRetentionDays: { min: 1, max: 3650 },
    historyMaxEntriesPerImage: { min: 1, max: 1000 },
} as const

export type ScanPolicyDraft = {
    readonly rescanEnabled: boolean
    readonly rescanMaxAgeHours: string
    readonly historyRetentionDays: string
    readonly historyMaxEntriesPerImage: string
}

export type ScanPolicyDraftErrors = Partial<
    Record<
        | 'rescanMaxAgeHours'
        | 'historyRetentionDays'
        | 'historyMaxEntriesPerImage',
        string
    >
>

export function scanPolicyDraftFromPolicy(
    policy: FleetImageScanPolicy
): ScanPolicyDraft {
    return {
        rescanEnabled: policy.rescanEnabled,
        rescanMaxAgeHours: String(policy.rescanMaxAgeHours),
        historyRetentionDays: String(policy.historyRetentionDays),
        historyMaxEntriesPerImage: String(policy.historyMaxEntriesPerImage),
    }
}

export function scanPolicyDraftErrors(
    draft: ScanPolicyDraft
): ScanPolicyDraftErrors {
    const errors: ScanPolicyDraftErrors = {}
    if (
        parseBoundedInt(
            draft.rescanMaxAgeHours,
            SCAN_POLICY_LIMITS.rescanMaxAgeHours.min,
            SCAN_POLICY_LIMITS.rescanMaxAgeHours.max
        ) === null
    ) {
        errors.rescanMaxAgeHours =
            'Enter a whole number of hours from 1 to 8760.'
    }
    if (
        parseBoundedInt(
            draft.historyRetentionDays,
            SCAN_POLICY_LIMITS.historyRetentionDays.min,
            SCAN_POLICY_LIMITS.historyRetentionDays.max
        ) === null
    ) {
        errors.historyRetentionDays =
            'Enter a whole number of days from 1 to 3650.'
    }
    if (
        parseBoundedInt(
            draft.historyMaxEntriesPerImage,
            SCAN_POLICY_LIMITS.historyMaxEntriesPerImage.min,
            SCAN_POLICY_LIMITS.historyMaxEntriesPerImage.max
        ) === null
    ) {
        errors.historyMaxEntriesPerImage =
            'Enter a whole number of entries from 1 to 1000.'
    }
    return errors
}

export function scanPolicyFromDraft(
    draft: ScanPolicyDraft
): FleetUpdateImageScanPolicyInput | null {
    if (Object.keys(scanPolicyDraftErrors(draft)).length > 0) return null
    const rescanMaxAgeHours = parseBoundedInt(
        draft.rescanMaxAgeHours,
        SCAN_POLICY_LIMITS.rescanMaxAgeHours.min,
        SCAN_POLICY_LIMITS.rescanMaxAgeHours.max
    )
    const historyRetentionDays = parseBoundedInt(
        draft.historyRetentionDays,
        SCAN_POLICY_LIMITS.historyRetentionDays.min,
        SCAN_POLICY_LIMITS.historyRetentionDays.max
    )
    const historyMaxEntriesPerImage = parseBoundedInt(
        draft.historyMaxEntriesPerImage,
        SCAN_POLICY_LIMITS.historyMaxEntriesPerImage.min,
        SCAN_POLICY_LIMITS.historyMaxEntriesPerImage.max
    )
    if (
        rescanMaxAgeHours === null ||
        historyRetentionDays === null ||
        historyMaxEntriesPerImage === null
    ) {
        return null
    }
    return {
        rescanEnabled: draft.rescanEnabled,
        rescanMaxAgeHours,
        historyRetentionDays,
        historyMaxEntriesPerImage,
    }
}

export function scanPolicyDraftEqualsPolicy(
    draft: ScanPolicyDraft,
    policy: FleetImageScanPolicy
): boolean {
    return (
        draft.rescanEnabled === policy.rescanEnabled &&
        parseBoundedInt(
            draft.rescanMaxAgeHours,
            SCAN_POLICY_LIMITS.rescanMaxAgeHours.min,
            SCAN_POLICY_LIMITS.rescanMaxAgeHours.max
        ) === policy.rescanMaxAgeHours &&
        parseBoundedInt(
            draft.historyRetentionDays,
            SCAN_POLICY_LIMITS.historyRetentionDays.min,
            SCAN_POLICY_LIMITS.historyRetentionDays.max
        ) === policy.historyRetentionDays &&
        parseBoundedInt(
            draft.historyMaxEntriesPerImage,
            SCAN_POLICY_LIMITS.historyMaxEntriesPerImage.min,
            SCAN_POLICY_LIMITS.historyMaxEntriesPerImage.max
        ) === policy.historyMaxEntriesPerImage
    )
}
