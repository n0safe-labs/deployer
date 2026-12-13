/**
 * The approval ledger, kept pure.
 *
 * A deployment approval is satisfied by N DISTINCT project members. The table
 * that stores votes is append-only, so this module decides what the rows mean:
 * duplicate votes from one person count once, a requester may only vote on a
 * one-person project, and one rejection settles the request. Break glass is a
 * separate fact the caller already authorised, never something a vote grants.
 */

export type ApprovalVoteDecision = 'approved' | 'rejected' | 'break_glass'

export type ApprovalVote = {
    readonly userId: string
    readonly decision: ApprovalVoteDecision
    readonly comment?: string | null
    readonly decidedAt: string
}

export type ApprovalLedgerState = {
    readonly approvals: number
    readonly approvedBy: readonly string[]
    readonly rejectedBy: readonly string[]
    readonly rejected: boolean
    readonly satisfied: boolean
    /** Approvals still missing; 0 once the request is satisfied or settled. */
    readonly remaining: number
    readonly breakGlass: boolean
}

export type ApprovalLedgerInput = {
    readonly votes: readonly ApprovalVote[]
    readonly requiredApprovals: number
    readonly requesterId: string
    readonly soleProjectMember: boolean
    /** True only when a caller separately authorised break glass. */
    readonly breakGlassApplied?: boolean
}

export type ApprovalVoteContext = {
    readonly requesterId: string
    readonly soleProjectMember: boolean
}

/**
 * The effective decision of each eligible voter. A rejection wins over anything
 * else the same person recorded, and a requester is ineligible unless the
 * project has no one else.
 */
function effectiveVotes(
    input: ApprovalLedgerInput
): Map<string, ApprovalVoteDecision> {
    const effective = new Map<string, ApprovalVoteDecision>()
    for (const vote of input.votes) {
        if (vote.userId === input.requesterId && !input.soleProjectMember) {
            continue
        }
        const current = effective.get(vote.userId)
        if (current === 'rejected') continue
        if (vote.decision === 'rejected') {
            effective.set(vote.userId, 'rejected')
            continue
        }
        if (vote.decision === 'break_glass') {
            if (current === undefined) effective.set(vote.userId, 'break_glass')
            continue
        }
        // A break-glass vote is not an approval, but a later real approval is.
        if (current !== 'break_glass') effective.set(vote.userId, 'approved')
    }
    return effective
}

/**
 * What the recorded votes mean right now. `requiredApprovals` is the resolved
 * policy count; 0 or less means nothing is required.
 */
export function approvalLedgerState(
    input: ApprovalLedgerInput
): ApprovalLedgerState {
    const requiredApprovals = Math.max(0, Math.trunc(input.requiredApprovals))
    const approvedBy: string[] = []
    const rejectedBy: string[] = []
    for (const [userId, decision] of effectiveVotes(input)) {
        if (decision === 'approved') approvedBy.push(userId)
        if (decision === 'rejected') rejectedBy.push(userId)
    }
    const rejected = rejectedBy.length > 0
    const breakGlass = input.breakGlassApplied === true
    const satisfied =
        !rejected && (breakGlass || approvedBy.length >= requiredApprovals)
    return {
        approvals: approvedBy.length,
        approvedBy,
        rejectedBy,
        rejected,
        satisfied,
        remaining:
            satisfied || rejected
                ? 0
                : Math.max(0, requiredApprovals - approvedBy.length),
        breakGlass,
    }
}

/**
 * Validate and append one vote. A refusal returns the ledger unchanged and a
 * sentence explaining why, so the caller maps it to its own error type.
 */
export function recordApprovalVote(
    votes: readonly ApprovalVote[],
    vote: ApprovalVote,
    context: ApprovalVoteContext
): { votes: readonly ApprovalVote[]; problem: string | null } {
    if (votes.some((entry) => entry.userId === vote.userId)) {
        return {
            votes,
            problem: `User '${vote.userId}' has already voted on this approval`,
        }
    }
    if (votes.some((entry) => entry.decision === 'rejected')) {
        return {
            votes,
            problem: 'This approval request has already been rejected',
        }
    }
    if (vote.userId === context.requesterId && !context.soleProjectMember) {
        return {
            votes,
            problem: 'The requester cannot vote on their own approval request',
        }
    }
    return { votes: [...votes, vote], problem: null }
}
