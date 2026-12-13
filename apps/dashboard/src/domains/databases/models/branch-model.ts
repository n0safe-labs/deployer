import type {
    DatabaseBranch,
    DatabaseBranchMode,
    DatabaseBranchStatus,
} from '@deployer/bff-contracts'
import type { ManagedDatabaseEngine } from '@deployer/contracts-entities'
import type { Tone } from '@deployer/ui/dashboard'

import type { StateMark } from '../model'

/**
 * The branch panel's vocabulary.
 *
 * Every word comes from the row the runtime wrote. "Ready" is the runtime's own
 * `ready`, which it only writes after the restore exited 0 and the database was
 * verified; this module never upgrades a `creating`/`failed` row to a success.
 */

export const BRANCH_STATUS_OPTIONS = [
    'all',
    'creating',
    'restoring',
    'ready',
    'failed',
    'expiring',
    'expired',
    'deleting',
    'deleted',
] as const
export type BranchStatusFilter = (typeof BRANCH_STATUS_OPTIONS)[number]

export const BRANCH_MODE_OPTIONS = ['live', 'backup', 'pitr'] as const

/** `12 min`, `3 h`, `7 d` — a TTL is a bound, not a promise of precision. */
export function formatBranchTtl(seconds: number): string {
    if (seconds < 60) return `${String(seconds)} s`
    if (seconds < 3600) return `${String(Math.round(seconds / 60))} min`
    if (seconds < 24 * 60 * 60) return `${String(Math.round(seconds / 3600))} h`
    return `${String(Math.round(seconds / (24 * 60 * 60)))} d`
}

/**
 * The expiry countdown. A `ready` row whose TTL has elapsed is reported as
 * "Expiry passed" (the sweeper has not run yet), never as usable.
 */
export function branchExpiry(
    branch: Pick<DatabaseBranch, 'expiresAt' | 'status' | 'usable'>,
    now: Date = new Date()
): { tone: Tone; word: string; detail: string | null } {
    if (branch.expiresAt === null) {
        return { tone: 'idle', word: 'No expiry', detail: null }
    }
    const expiresAt = new Date(branch.expiresAt)
    const remainingMs = expiresAt.getTime() - now.getTime()
    if (remainingMs <= 0) {
        if (branch.status === 'expired') {
            return { tone: 'idle', word: 'Expired', detail: null }
        }
        return {
            tone: 'fault',
            word: 'Expiry passed',
            detail: 'The sweeper has not dropped this branch yet; it is not usable.',
        }
    }
    const seconds = Math.ceil(remainingMs / 1000)
    return {
        tone: 'idle',
        word: `Expires in ${formatBranchTtl(seconds)}`,
        detail: expiresAt.toISOString(),
    }
}

export function branchStatus(status: DatabaseBranchStatus): StateMark {
    switch (status) {
        case 'creating':
            return { tone: 'motion', word: 'Creating' }
        case 'restoring':
            return { tone: 'motion', word: 'Restoring' }
        case 'ready':
            return { tone: 'live', word: 'Ready' }
        case 'failed':
            return { tone: 'fault', word: 'Failed' }
        case 'expiring':
            return { tone: 'motion', word: 'Expiring' }
        case 'expired':
            return { tone: 'idle', word: 'Expired' }
        case 'deleting':
            return { tone: 'motion', word: 'Deleting' }
        case 'deleted':
            return { tone: 'idle', word: 'Deleted' }
    }
}

/** The status word plus the honest caveat that `ready` does not outlive its TTL. */
export function branchState(
    branch: Pick<DatabaseBranch, 'status' | 'expiresAt' | 'usable'>,
    now: Date = new Date()
): StateMark {
    const mark = branchStatus(branch.status)
    if (branch.status === 'ready' && !branch.usable) {
        return { tone: 'fault', word: 'Expiry passed' }
    }
    if (branch.status === 'ready' && branch.expiresAt !== null) {
        const expiry = branchExpiry(branch, now)
        return { tone: mark.tone, word: `${mark.word} · ${expiry.word}` }
    }
    return mark
}

export function branchMode(mode: DatabaseBranchMode): {
    label: string
    phrase: string
    description: string
} {
    switch (mode) {
        case 'live':
            return {
                label: 'Live copy',
                phrase: 'Branch from live',
                description:
                    'The runtime dumps the source now and restores the dump into a new database on the same instance. This is a full data copy, not a template or copy-on-write shortcut.',
            }
        case 'backup':
            return {
                label: 'Backup restore',
                phrase: 'Branch from backup',
                description:
                    'The runtime decrypts one completed backup artifact and restores it into a new database. The live source is not read.',
            }
        case 'pitr':
            return {
                label: 'Point in time',
                phrase: 'Branch at a point in time',
                description:
                    'PITR is validated against the shipped recoverability window. The shipped restore recovers a whole-instance volume, so the runtime refuses a logical branch with branch_source_unsupported instead of pretending to copy data.',
            }
    }
}

export function branchModeLabel(mode: DatabaseBranchMode): string {
    return branchMode(mode).label
}

/** A clone is a live copy of another branch; show that instead of "Live copy". */
export function branchSourceLabel(
    branch: Pick<DatabaseBranch, 'mode' | 'metadata'>
): string {
    const parent = branch.metadata?.cloneOfBranchId
    return typeof parent === 'string'
        ? 'Clone of a branch'
        : branchModeLabel(branch.mode)
}

/**
 * Whether the branch belongs to a preview. A preview teardown owns these rows, so
 * deleting one by hand can break the preview it belongs to.
 */
export function branchIsPreview(
    branch: Pick<DatabaseBranch, 'createdBy' | 'metadata'>
): boolean {
    if (branch.createdBy === 'preview') return true
    return (
        branch.metadata?.preview === true ||
        branch.metadata?.owner === 'preview'
    )
}

/**
 * Why the create dialog must keep a mode closed, or null when it may open.
 * These mirror the runtime's own refusals; the server still decides.
 */
export function branchCreateDisabledReason(input: {
    engine: ManagedDatabaseEngine
    sourceStatus: string
    mode: DatabaseBranchMode
    backupCount: number
    pitrEnabled: boolean
}): string | null {
    if (input.engine !== 'postgres') {
        return `Branching is implemented for Postgres databases only, not '${input.engine}'`
    }
    if (input.sourceStatus !== 'running') {
        return 'The source database must be running; branching dumps or restores inside its container'
    }
    if (input.mode === 'backup' && input.backupCount === 0) {
        return 'This database has no completed backup artifact to restore yet'
    }
    if (input.mode === 'pitr') {
        if (!input.pitrEnabled) {
            return 'Point-in-time recovery is not enabled, so there is no recoverable window'
        }
        return 'The shipped PITR restore recovers a whole-instance volume and cannot target a logical branch; use a live or backup branch'
    }
    return null
}

/** A failed branch is visible, but it may still be deleted so the database is cleaned up. */
export function branchDeleteDisabledReason(
    branch: Pick<DatabaseBranch, 'status'>
): string | null {
    if (branch.status === 'deleted') return 'This branch is already deleted'
    if (branch.status === 'creating' || branch.status === 'restoring') {
        return 'Wait for the restore to finish or fail before deleting this branch'
    }
    return null
}

export function branchCloneDisabledReason(
    branch: Pick<DatabaseBranch, 'status' | 'usable' | 'expiresAt'>,
    now: Date = new Date()
): string | null {
    if (branch.status !== 'ready') {
        return 'Only a ready branch can be cloned'
    }
    if (!branch.usable) {
        return 'This branch has passed its expiry and can no longer be cloned'
    }
    if (branch.expiresAt !== null) {
        const remaining = new Date(branch.expiresAt).getTime() - now.getTime()
        if (remaining <= 0) {
            return 'This branch has passed its expiry and can no longer be cloned'
        }
    }
    return null
}

/** The default dialog TTLs, bounded to the contract's own maximum. */
export const BRANCH_TTL_CHOICES = [
    { value: 'none', label: 'No expiry', seconds: null },
    { value: '3600', label: '1 hour', seconds: 3600 },
    { value: '21600', label: '6 hours', seconds: 6 * 60 * 60 },
    { value: '86400', label: '1 day', seconds: 24 * 60 * 60 },
    { value: '604800', label: '7 days', seconds: 7 * 24 * 60 * 60 },
] as const

export type BranchTtlChoice = (typeof BRANCH_TTL_CHOICES)[number]['value']

export function branchTtlSeconds(choice: BranchTtlChoice): number | undefined {
    const selected = BRANCH_TTL_CHOICES.find((item) => item.value === choice)
    return selected?.seconds ?? undefined
}

/** A short, unambiguous suffix for the create dialog. */
export function defaultBranchSuffix(now: Date = new Date()): string {
    const stamp = now
        .toISOString()
        .replace(/[-:]/g, '')
        .replace(/\..*$/, '')
        .toLowerCase()
    return `copy-${stamp.slice(0, 15)}`
}
