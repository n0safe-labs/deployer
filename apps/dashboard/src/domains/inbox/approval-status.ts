/**
 * Pure display helpers for action-bound approval status in the inbox.
 *
 * Kept outside JSX so status words/tones, expiry derivation, action labels and the decision
 * sheet link are tested once and the page only renders the returned facts.
 */

export type ApprovalStatus =
    'pending' | 'approved' | 'denied' | 'expired' | 'consumed'

export interface ApprovalStatusInput {
    readonly id?: string
    readonly permission?: string
    readonly actionType?: string | null
    readonly actionId?: string | null
    readonly resourceHash?: string | null
    readonly status?: string | null
    readonly expired?: boolean | null
    readonly expiresAt?: string | Date | null
    readonly consumedAt?: string | Date | null
    readonly approvals?: number
    readonly requiredApprovals?: number
    readonly isOwn?: boolean
}

export interface ApprovalStatusView {
    readonly status: ApprovalStatus
    readonly word: string
    readonly tone: 'idle' | 'live' | 'fault'
    /** True only while a non-own pending request is still open for a decision. */
    readonly actionable: boolean
    readonly expired: boolean
    readonly consumed: boolean
    /** Progress sentence (`1 of 2 approvals`), or null when the contract omitted counts. */
    readonly progress: string | null
}

/** Dashboard route that opens one approval's decision sheet. */
export function approvalLink(id: string): string {
    return `/inbox?approval=${encodeURIComponent(id)}`
}

/** True when the server said expired, the clock passed `expiresAt`, or status is expired. */
export function approvalIsExpired(
    input: ApprovalStatusInput,
    now: Date = new Date()
): boolean {
    if (input.expired === true || input.status === 'expired') return true
    if (input.status === 'consumed' || input.consumedAt != null) return false
    if (input.status === 'denied') return false
    if (input.expiresAt === null || input.expiresAt === undefined) return false
    const expiresAt = new Date(input.expiresAt).getTime()
    if (Number.isNaN(expiresAt)) return false
    return expiresAt <= now.getTime()
}

export function approvalIsConsumed(input: ApprovalStatusInput): boolean {
    return input.status === 'consumed' || input.consumedAt != null
}

/** Status word, tone and whether the decision buttons should be offered. */
export function approvalStatusView(
    input: ApprovalStatusInput,
    now: Date = new Date()
): ApprovalStatusView {
    const consumed = approvalIsConsumed(input)
    const expired = !consumed && approvalIsExpired(input, now)
    const rawStatus = input.status ?? 'pending'
    const status: ApprovalStatus = consumed
        ? 'consumed'
        : expired
          ? 'expired'
          : rawStatus === 'pending' ||
              rawStatus === 'approved' ||
              rawStatus === 'denied' ||
              rawStatus === 'expired' ||
              rawStatus === 'consumed'
            ? rawStatus
            : 'pending'
    const progress =
        input.approvals === undefined || input.requiredApprovals === undefined
            ? null
            : `${String(input.approvals)} of ${String(input.requiredApprovals)} approvals`
    if (status === 'consumed') {
        return {
            status,
            word: 'Consumed',
            tone: 'live',
            actionable: false,
            expired,
            consumed,
            progress,
        }
    }
    if (status === 'expired') {
        return {
            status,
            word: 'Expired',
            tone: 'idle',
            actionable: false,
            expired: true,
            consumed,
            progress,
        }
    }
    if (status === 'approved') {
        return {
            status,
            word: 'Approved',
            tone: 'live',
            actionable: false,
            expired: false,
            consumed,
            progress,
        }
    }
    if (status === 'denied') {
        return {
            status,
            word: 'Denied',
            tone: 'idle',
            actionable: false,
            expired: false,
            consumed,
            progress,
        }
    }
    return {
        status: 'pending',
        word: 'Pending',
        tone: 'idle',
        actionable: input.isOwn !== true,
        expired: false,
        consumed,
        progress,
    }
}

const ACTION_LABELS: Record<string, string> = {
    'organization.role_binding.grant': 'Grant organization role binding',
    'organization.role_binding.revoke': 'Revoke organization role binding',
    'service-account.token.mint': 'Mint service account token',
    'service-account.token.revoke': 'Revoke service account token',
    'service-account.revoke': 'Revoke service account',
    'api_key.revoke': 'Revoke API key',
    'user.delete': 'Delete account',
}

/** Human action label for an action-bound request, falling back to the permission. */
export function approvalActionLabel(input: {
    readonly actionType?: string | null
    readonly permission?: string
}): string {
    const actionType = input.actionType ?? null
    if (actionType !== null && ACTION_LABELS[actionType] !== undefined) {
        return ACTION_LABELS[actionType]
    }
    return input.permission ?? actionType ?? 'Protected action'
}

/** The bound target (actionId/resourceHash) as a compact one-line description. */
export function approvalBindingSummary(input: {
    readonly actionId?: string | null
    readonly resourceHash?: string | null
}): string {
    const actionId = input.actionId ?? null
    const resourceHash = input.resourceHash ?? null
    if (actionId === null && resourceHash === null) return 'Legacy request'
    const parts: string[] = []
    if (actionId !== null) parts.push(`action ${actionId}`)
    if (resourceHash !== null) {
        parts.push(
            resourceHash.length > 12
                ? `resource ${resourceHash.slice(0, 12)}…`
                : `resource ${resourceHash}`
        )
    }
    return parts.join(' · ')
}

/** One-line status detail for the sheet/row: expiry, consumption or approval progress. */
export function approvalStatusDetail(
    input: ApprovalStatusInput,
    now: Date = new Date()
): string {
    const view = approvalStatusView(input, now)
    if (view.status === 'consumed') {
        const at = input.consumedAt
        return at == null
            ? 'Approval consumed'
            : `Consumed ${new Date(at).toISOString()}`
    }
    if (view.status === 'expired') {
        return input.expiresAt == null
            ? 'Approval expired'
            : `Expired ${new Date(input.expiresAt).toISOString()}`
    }
    if (view.status === 'approved') {
        return 'Approved — waiting for the requester to apply it'
    }
    if (view.status === 'denied') return 'Denied'
    const expires =
        input.expiresAt == null
            ? ''
            : ` · expires ${new Date(input.expiresAt).toISOString()}`
    return `${view.progress ?? 'Pending'}${expires}`
}
