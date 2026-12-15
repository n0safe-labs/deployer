import { describe, expect, it } from 'vitest'

import { buildReleaseActions } from './release-action-centre'

import type { ReleaseActionFacts } from './release-action-centre'

/**
 * The action centre's judgement: which of cancel, retry and rollback is
 * offered for a release, and the sentence shown when it is not. The rules
 * mirror the runtime's own state checks (see `release-action-centre.ts`);
 * these cases pin both the offer and the refusal wording, and the
 * fail-closed behaviour when a fact could not be read.
 */

const TARGET = {
    id: 'target-1',
    name: 'run abcdef12',
    commit: 'abcdef1234567890',
    createdAt: '2026-12-01T10:00:00.000Z',
}

function facts(
    overrides: Partial<ReleaseActionFacts> = {}
): ReleaseActionFacts {
    return {
        status: 'failed',
        approvalStatus: null,
        approvalUnread: false,
        rollbackTargets: [TARGET],
        rollbackUnread: false,
        manifestIntegrity: 'verified',
        manifestRefusalReason: null,
        ...overrides,
    }
}

describe('buildReleaseActions', () => {
    it('offers cancel for a deployment still moving, and refuses retry and rollback', () => {
        const centre = buildReleaseActions(facts({ status: 'deploying' }))

        expect(centre.cancel.available).toBe(true)
        expect(centre.cancel.refusalReason).toBeNull()
        expect(centre.cancel.consequence?.summary).toContain(
            'recorded as cancelled'
        )
        expect(centre.cancel.consequence?.stays?.join(' ')).toContain(
            'keeps serving untouched'
        )

        expect(centre.retry.available).toBe(false)
        expect(centre.retry.refusalReason).toContain(
            'Only a failed or cancelled deployment can be retried'
        )

        expect(centre.rollback.available).toBe(false)
        expect(centre.rollback.refusalReason).toContain('still moving')
    })

    it('offers retry and rollback for a failed deployment with a verified manifest and a target', () => {
        const centre = buildReleaseActions(facts())

        expect(centre.cancel.available).toBe(false)
        expect(centre.cancel.refusalReason).toContain('has settled')

        expect(centre.retry.available).toBe(true)
        expect(centre.retry.consequence?.reuses).toContain('sealed manifest')
        expect(centre.retry.consequence?.summary).toContain('A new deployment')

        expect(centre.rollback.available).toBe(true)
        expect(centre.rollback.consequence?.becomesLive).toContain(TARGET.name)
        expect(centre.rollback.consequence?.neverRestores).toHaveLength(2)
        expect(centre.rollback.consequence?.neverRestores?.join(' ')).toContain(
            'changed since'
        )
    })

    it('names the approval for a deployment waiting on a decision', () => {
        const centre = buildReleaseActions(
            facts({
                status: 'awaiting_approval',
                approvalStatus: 'pending',
                rollbackTargets: [TARGET],
            })
        )

        expect(centre.cancel.available).toBe(true)
        expect(centre.cancel.consequence?.summary).toContain(
            'approval request is settled as rejected'
        )
        expect(centre.retry.refusalReason).toContain(
            'Only a failed or cancelled'
        )
        expect(centre.rollback.available).toBe(false)
        expect(centre.rollback.refusalReason).toContain('waiting for approval')
    })

    it('refuses retry with the runtime refusal when the sealed manifest is missing', () => {
        const centre = buildReleaseActions(
            facts({
                manifestIntegrity: 'missing',
                manifestRefusalReason:
                    'No sealed manifest was recorded for this deployment.',
            })
        )

        expect(centre.retry.available).toBe(false)
        expect(centre.retry.refusalReason).toBe(
            'No sealed manifest was recorded for this deployment.'
        )
        // Rollback does not depend on THIS release's manifest.
        expect(centre.rollback.available).toBe(true)
    })

    it('refuses actions whose facts could not be read, instead of guessing', () => {
        const unreadApproval = buildReleaseActions(
            facts({ approvalUnread: true })
        )
        expect(unreadApproval.retry.available).toBe(false)
        expect(unreadApproval.retry.refusalReason).toContain(
            'approval state could not be checked'
        )
        expect(unreadApproval.rollback.available).toBe(false)
        expect(unreadApproval.rollback.refusalReason).toContain(
            'approval state could not be checked'
        )

        const unreadManifest = buildReleaseActions(
            facts({ manifestIntegrity: null })
        )
        expect(unreadManifest.retry.available).toBe(false)
        expect(unreadManifest.retry.refusalReason).toContain(
            'sealed manifest could not be checked'
        )

        const unreadTargets = buildReleaseActions(
            facts({ rollbackUnread: true })
        )
        expect(unreadTargets.rollback.available).toBe(false)
        expect(unreadTargets.rollback.refusalReason).toContain('not read')
        // Retry does not depend on the rollback-targets read.
        expect(unreadTargets.retry.available).toBe(true)
    })

    it('refuses rollback with no earlier successful deployment to restore', () => {
        const centre = buildReleaseActions(
            facts({ status: 'success', rollbackTargets: [] })
        )

        expect(centre.rollback.available).toBe(false)
        expect(centre.rollback.refusalReason).toContain(
            'no earlier successful deployment'
        )
        expect(centre.retry.available).toBe(false)
        expect(centre.cancel.available).toBe(false)
    })

    it('offers retry for a cancelled deployment, reusing its sealed manifest', () => {
        const centre = buildReleaseActions(facts({ status: 'cancelled' }))

        expect(centre.retry.available).toBe(true)
        expect(centre.retry.consequence?.stays?.join(' ')).toContain(
            'keeps serving until the retry succeeds'
        )
    })
})
