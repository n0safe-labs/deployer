import { describe, expect, it } from 'vitest'

import {
    approvalLedgerState,
    recordApprovalVote,
    type ApprovalVote,
    type ApprovalVoteDecision,
} from './deployment-approval.ledger'

const DECIDED_AT = '2026-12-08T10:00:00.000Z'

function vote(
    userId: string,
    decision: ApprovalVoteDecision,
    decidedAt: string = DECIDED_AT
): ApprovalVote {
    return { userId, decision, decidedAt }
}

const ledger = (
    votes: readonly ApprovalVote[],
    overrides: {
        requiredApprovals?: number
        requesterId?: string
        soleProjectMember?: boolean
        breakGlassApplied?: boolean
    } = {}
) =>
    approvalLedgerState({
        votes,
        requiredApprovals: 2,
        requesterId: 'requester',
        soleProjectMember: false,
        ...overrides,
    })

describe('approvalLedgerState', () => {
    it('is satisfied by two distinct approvers', () => {
        expect(
            ledger([vote('alice', 'approved'), vote('bob', 'approved')])
        ).toEqual({
            approvals: 2,
            approvedBy: ['alice', 'bob'],
            rejectedBy: [],
            rejected: false,
            satisfied: true,
            remaining: 0,
            breakGlass: false,
        })
    })

    it('counts the same person once however many times they vote', () => {
        expect(
            ledger([
                vote('alice', 'approved'),
                vote('alice', 'approved', '2026-12-08T10:05:00.000Z'),
            ])
        ).toMatchObject({
            approvals: 1,
            approvedBy: ['alice'],
            satisfied: false,
            remaining: 1,
        })
    })

    it('ignores the requester’s own vote unless they are the sole member', () => {
        expect(
            ledger([vote('requester', 'approved')], {
                requiredApprovals: 1,
                requesterId: 'requester',
                soleProjectMember: false,
            })
        ).toMatchObject({
            approvals: 0,
            approvedBy: [],
            satisfied: false,
            remaining: 1,
        })
        expect(
            ledger([vote('requester', 'approved')], {
                requiredApprovals: 1,
                requesterId: 'requester',
                soleProjectMember: true,
            })
        ).toMatchObject({
            approvals: 1,
            approvedBy: ['requester'],
            satisfied: true,
            remaining: 0,
        })
    })

    it('settles rejected immediately and never lets an approval outvote it', () => {
        expect(
            ledger([vote('alice', 'approved'), vote('bob', 'rejected')])
        ).toMatchObject({
            approvals: 1,
            approvedBy: ['alice'],
            rejectedBy: ['bob'],
            rejected: true,
            satisfied: false,
            remaining: 0,
        })
        expect(
            ledger([
                vote('bob', 'rejected'),
                vote('alice', 'approved'),
                vote('carol', 'approved'),
            ])
        ).toMatchObject({ rejected: true, satisfied: false })
    })

    it('lets a rejection override the same person’s earlier approval', () => {
        expect(
            ledger([
                vote('alice', 'approved'),
                vote('alice', 'rejected', '2026-12-08T10:05:00.000Z'),
            ])
        ).toMatchObject({
            approvals: 0,
            approvedBy: [],
            rejectedBy: ['alice'],
            rejected: true,
            satisfied: false,
        })
    })

    it('counts remaining approvals down to zero', () => {
        expect(ledger([vote('alice', 'approved')])).toMatchObject({
            approvals: 1,
            remaining: 1,
        })
        expect(ledger([], { requiredApprovals: 0 })).toMatchObject({
            approvals: 0,
            satisfied: true,
            remaining: 0,
        })
    })

    it('treats break glass as satisfaction only when the caller applied it', () => {
        expect(
            ledger([vote('alice', 'approved')], {
                breakGlassApplied: false,
            })
        ).toMatchObject({ satisfied: false, breakGlass: false, remaining: 1 })
        expect(
            ledger([vote('alice', 'approved')], {
                breakGlassApplied: true,
            })
        ).toMatchObject({ satisfied: true, breakGlass: true, remaining: 0 })
    })

    it('does not let a break_glass vote grant satisfaction by itself', () => {
        expect(
            ledger([vote('alice', 'break_glass')], {
                requiredApprovals: 1,
                breakGlassApplied: false,
            })
        ).toMatchObject({
            approvals: 0,
            approvedBy: [],
            satisfied: false,
            breakGlass: false,
        })
    })

    it('keeps a rejection ahead of an applied break glass', () => {
        expect(
            ledger([vote('bob', 'rejected')], { breakGlassApplied: true })
        ).toMatchObject({ rejected: true, satisfied: false })
    })
})

describe('recordApprovalVote', () => {
    const context = {
        requesterId: 'requester',
        soleProjectMember: false,
    }

    it('appends an eligible vote', () => {
        const existing = [vote('alice', 'approved')]
        const result = recordApprovalVote(
            existing,
            vote('bob', 'approved'),
            context
        )
        expect(result.problem).toBeNull()
        expect(result.votes).toEqual([
            vote('alice', 'approved'),
            vote('bob', 'approved'),
        ])
    })

    it('refuses a duplicate vote from the same person', () => {
        const existing = [vote('alice', 'approved')]
        const result = recordApprovalVote(
            existing,
            vote('alice', 'rejected'),
            context
        )
        expect(result.votes).toBe(existing)
        expect(result.problem).toMatch(/already voted/)
    })

    it('refuses the requester unless they are the sole project member', () => {
        const refused = recordApprovalVote(
            [],
            vote('requester', 'approved'),
            context
        )
        expect(refused.problem).toMatch(/requester/)
        expect(refused.votes).toEqual([])

        const allowed = recordApprovalVote([], vote('requester', 'approved'), {
            requesterId: 'requester',
            soleProjectMember: true,
        })
        expect(allowed.problem).toBeNull()
        expect(allowed.votes).toHaveLength(1)
    })

    it('refuses every later vote once a rejection is recorded', () => {
        const existing = [vote('alice', 'rejected')]
        const result = recordApprovalVote(
            existing,
            vote('bob', 'approved'),
            context
        )
        expect(result.votes).toBe(existing)
        expect(result.problem).toMatch(/already been rejected/)
    })
})
