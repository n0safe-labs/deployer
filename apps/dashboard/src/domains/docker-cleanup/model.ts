import type {
    DockerCleanupDiskUsage,
    DockerCleanupPolicy,
    DockerCleanupRun,
    DockerCleanupRunStatus,
    DockerCleanupScopeCounts,
} from '@deployer/bff-contracts'
import type { Tone } from '@deployer/ui/dashboard'

/**
 * The Docker cleanup screen's vocabulary and the pure conversions between its form and the
 * policy the runtime stores.
 *
 * The policy is a whole document, not a patch: an empty field means "no trigger", and a disabled
 * policy may have neither a trigger nor a scope. Everything here mirrors the runtime's schema so
 * the form can say why a document is refused before the request leaves the browser.
 */

export type CleanupScopeKey = keyof DockerCleanupPolicy['scopes']

export const CLEANUP_SCOPES: readonly {
    key: CleanupScopeKey
    countsKey: keyof DockerCleanupScopeCounts
    label: string
    description: string
}[] = [
    {
        key: 'images',
        countsKey: 'images',
        label: 'Unused images',
        description: 'Images no container uses, older than the minimum age.',
    },
    {
        key: 'stoppedContainers',
        countsKey: 'containers',
        label: 'Stopped containers',
        description:
            'Containers that are not running and are older than the minimum age.',
    },
    {
        key: 'danglingVolumes',
        countsKey: 'volumes',
        label: 'Dangling volumes',
        description: 'Volumes no container mounts, older than the minimum age.',
    },
    {
        key: 'unusedNetworks',
        countsKey: 'networks',
        label: 'Unused networks',
        description:
            'Local networks no container is attached to. Swarm overlays are never removed here.',
    },
    {
        key: 'builderCache',
        countsKey: 'builderCache',
        label: 'Builder cache',
        description:
            'Unused BuildKit cache entries. The engine prunes this scope regardless of age.',
    },
]

export const CLEANUP_RUN_STATUS: Record<
    DockerCleanupRunStatus,
    { tone: Tone; word: string }
> = {
    running: { tone: 'motion', word: 'Running' },
    completed: { tone: 'live', word: 'Completed' },
    skipped: { tone: 'idle', word: 'Skipped' },
    error: { tone: 'fault', word: 'Failed' },
}

export const CLEANUP_TRIGGER_WORD: Record<DockerCleanupRun['trigger'], string> =
    {
        scheduled: 'Scheduled',
        manual: 'Manual',
    }

const CLEANUP_REASON: Record<string, string> = {
    'policy-disabled':
        'The policy is disabled, so no cleanup run started. Enable the policy to let the scheduler or a manual run proceed.',
    'already-running': 'A cleanup run is already in progress on this node.',
    'history-unavailable':
        'The run could not be recorded in the history, so it did not start.',
    'disk-unavailable':
        'The root filesystem could not be read, so the disk threshold could not be evaluated.',
    'below-threshold':
        'The disk is below every configured trigger, so this pass had nothing to reclaim.',
}

/** Known runtime reasons become a sentence; an unknown code stays visible instead of being hidden. */
export function cleanupReason(reason: string | null): string | null {
    if (reason === null || reason === '') return null
    return CLEANUP_REASON[reason] ?? reason
}

export interface CleanupDraft extends Record<string, unknown> {
    enabled: boolean
    dryRun: boolean
    diskThresholdPercent: string
    minFreeBytes: string
    intervalSeconds: string
    minAgeHours: string
    danglingImagesOnly: boolean
    scopes: Record<CleanupScopeKey, boolean>
    exclusions: string
}

export function cleanupDraft(policy: DockerCleanupPolicy): CleanupDraft {
    return {
        enabled: policy.enabled,
        dryRun: policy.dryRun,
        diskThresholdPercent:
            policy.diskThresholdPercent === null
                ? ''
                : String(policy.diskThresholdPercent),
        minFreeBytes:
            policy.minFreeBytes === null ? '' : String(policy.minFreeBytes),
        intervalSeconds: String(policy.intervalSeconds),
        minAgeHours: String(policy.minAgeHours),
        danglingImagesOnly: policy.danglingImagesOnly,
        scopes: { ...policy.scopes },
        exclusions: policy.exclusions.join('\n'),
    }
}

const EXCLUSION_PATTERN = /^[A-Za-z0-9._@/:-]+$/

/** One prefix per line; blank lines are ignored, order is kept. */
export function cleanupExclusions(text: string): string[] {
    return text
        .split('\n')
        .map((entry) => entry.trim())
        .filter((entry) => entry !== '')
}

function parseWhole(
    value: string,
    min: number,
    max: number
): number | undefined {
    if (!/^\d+$/.test(value.trim())) return undefined
    const parsed = Number(value)
    return parsed >= min && parsed <= max ? parsed : undefined
}

export function cleanupDraftErrors(
    draft: CleanupDraft
): Partial<Record<keyof CleanupDraft, string>> {
    const errors: Partial<Record<keyof CleanupDraft, string>> = {}
    const threshold = draft.diskThresholdPercent.trim()
    if (threshold !== '' && parseWhole(threshold, 1, 100) === undefined) {
        errors.diskThresholdPercent = 'Enter a whole percentage from 1 to 100.'
    }

    const free = draft.minFreeBytes.trim()
    if (
        free !== '' &&
        parseWhole(free, 0, Number.MAX_SAFE_INTEGER) === undefined
    ) {
        errors.minFreeBytes =
            'Enter a whole number of bytes, or leave it empty.'
    }

    if (parseWhole(draft.intervalSeconds, 60, 7 * 24 * 60 * 60) === undefined) {
        errors.intervalSeconds =
            'Enter a check interval from 60 seconds to 7 days (604800 seconds).'
    }

    if (parseWhole(draft.minAgeHours, 0, 365 * 24) === undefined) {
        errors.minAgeHours = 'Enter an age from 0 to 8760 hours (365 days).'
    }

    if (draft.enabled && !Object.values(draft.scopes).some(Boolean)) {
        errors.scopes = 'Choose at least one thing cleanup may remove.'
    }

    const lines = cleanupExclusions(draft.exclusions)
    if (lines.length > 200) {
        errors.exclusions = 'Use at most 200 exclusion prefixes.'
    } else {
        const invalid = lines.find(
            (line) => line.length > 255 || !EXCLUSION_PATTERN.test(line)
        )
        if (invalid !== undefined) {
            errors.exclusions = `"${invalid}" is not a valid prefix. Use letters, digits and . _ @ / : - only.`
        }
    }

    if (
        draft.enabled &&
        threshold === '' &&
        free === '' &&
        errors.diskThresholdPercent === undefined &&
        errors.minFreeBytes === undefined
    ) {
        errors.diskThresholdPercent =
            'An enabled policy needs a disk threshold or a minimum free space.'
    }

    return errors
}

/**
 * The complete policy body. `null` means the draft still has errors; the caller shows them via
 * `cleanupDraftErrors` instead of sending a partial document.
 */
export function cleanupPolicyFromDraft(
    draft: CleanupDraft
): DockerCleanupPolicy | null {
    if (Object.keys(cleanupDraftErrors(draft)).length > 0) return null
    return {
        enabled: draft.enabled,
        dryRun: draft.dryRun,
        diskThresholdPercent:
            draft.diskThresholdPercent.trim() === ''
                ? null
                : Number(draft.diskThresholdPercent),
        minFreeBytes:
            draft.minFreeBytes.trim() === ''
                ? null
                : Number(draft.minFreeBytes),
        intervalSeconds: Number(draft.intervalSeconds),
        minAgeHours: Number(draft.minAgeHours),
        danglingImagesOnly: draft.danglingImagesOnly,
        scopes: { ...draft.scopes },
        exclusions: cleanupExclusions(draft.exclusions),
    }
}

/** Whether the policy can ever run: enabled, at least one trigger and at least one scope. */
export function cleanupPolicyIsRunnable(policy: DockerCleanupPolicy): boolean {
    return (
        policy.enabled &&
        (policy.diskThresholdPercent !== null ||
            policy.minFreeBytes !== null) &&
        Object.values(policy.scopes).some(Boolean)
    )
}

export interface CleanupNextCheck {
    /** When the next scheduler evaluation is due, or null when no scheduled run exists yet. */
    at: string | null
    due: boolean
}

/**
 * The scheduler evaluates the policy at most once per interval, measured from the newest
 * *scheduled* run. A manual run does not reset that clock, so it is not considered here. The
 * status read carries no next-run timestamp, so this is derived and labelled as such in the UI.
 */
export function cleanupNextCheck(
    policy: DockerCleanupPolicy,
    runs: readonly DockerCleanupRun[],
    now: number = Date.now()
): CleanupNextCheck | null {
    if (!policy.enabled) return null
    const scheduled = runs.find(
        (run) =>
            run.trigger === 'scheduled' &&
            !Number.isNaN(Date.parse(run.startedAt))
    )
    if (scheduled === undefined) {
        return { at: null, due: false }
    }
    const at = Date.parse(scheduled.startedAt) + policy.intervalSeconds * 1000
    return { at: new Date(at).toISOString(), due: at <= now }
}

/** The disk reading a run recorded: the after value once it finished, otherwise the before value. */
export function cleanupDiskReading(
    run: DockerCleanupRun | null
): DockerCleanupDiskUsage | null {
    if (run === null) return null
    return run.diskAfter ?? run.diskBefore
}

export function cleanupPlanned(counts: DockerCleanupScopeCounts): number {
    return Object.values(counts).reduce(
        (total, scope) => total + scope.planned,
        0
    )
}

export function cleanupRemoved(counts: DockerCleanupScopeCounts): number {
    return Object.values(counts).reduce(
        (total, scope) => total + scope.removed,
        0
    )
}
