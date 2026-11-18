import type { Service } from '@deployer/contracts-entities'

/**
 * Retention is three-state, because `undefined` is a real state with a
 * documented meaning (keep the newest 5 successful runs, keep images).
 * Collapsing it to `false` on seed and writing it back turned "unset" into
 * "off" after any unrelated edit on this page.
 */
export type RetentionFlag = 'unset' | 'on' | 'off'

export interface RetentionDraft {
    maxSuccessfulDeployments: string
    keepArtifacts: RetentionFlag
    autoCleanup: RetentionFlag
}

export interface RetentionPayload {
    maxSuccessfulDeployments?: number
    keepArtifacts?: boolean
    autoCleanup?: boolean
}

export function isRetentionFlag(value: string): value is RetentionFlag {
    return value === 'unset' || value === 'on' || value === 'off'
}

export function toRetentionFlag(value: boolean | undefined): RetentionFlag {
    if (value === undefined) return 'unset'
    return value ? 'on' : 'off'
}

/** `undefined` means "omit the key", which clears a previously stored value. */
export function fromRetentionFlag(flag: RetentionFlag): boolean | undefined {
    if (flag === 'unset') return undefined
    return flag === 'on'
}

export function seedRetention(
    stored: Service['deploymentRetention']
): RetentionDraft {
    return {
        maxSuccessfulDeployments:
            stored?.maxSuccessfulDeployments === undefined
                ? ''
                : String(stored.maxSuccessfulDeployments),
        keepArtifacts: toRetentionFlag(stored?.keepArtifacts),
        autoCleanup: toRetentionFlag(stored?.autoCleanup),
    }
}

/**
 * The retention block to send, or `undefined` when the draft still matches the
 * stored value. Omitting it is what keeps a rename from rewriting retention.
 */
export function retentionPayload(
    stored: Service['deploymentRetention'],
    draft: RetentionDraft
): RetentionPayload | undefined {
    const storedLimit =
        stored?.maxSuccessfulDeployments === undefined
            ? ''
            : String(stored.maxSuccessfulDeployments)
    const unchanged =
        draft.maxSuccessfulDeployments.trim() === storedLimit &&
        draft.keepArtifacts === toRetentionFlag(stored?.keepArtifacts) &&
        draft.autoCleanup === toRetentionFlag(stored?.autoCleanup)
    if (unchanged) return undefined

    const keepArtifacts = fromRetentionFlag(draft.keepArtifacts)
    const autoCleanup = fromRetentionFlag(draft.autoCleanup)
    return {
        ...(draft.maxSuccessfulDeployments.trim()
            ? { maxSuccessfulDeployments: Number(draft.maxSuccessfulDeployments) }
            : {}),
        ...(keepArtifacts === undefined ? {} : { keepArtifacts }),
        ...(autoCleanup === undefined ? {} : { autoCleanup }),
    }
}
