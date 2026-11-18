import { describe, expect, it } from 'vitest'

import {
    ROLLBACK_NO_TARGET,
    ROLLBACK_UNDO_HINT,
    SECRET_COPY,
    cancelDialogCopy,
    restartToastCopy,
    rollbackToastCopy,
    stillServingCopy,
} from '../deploy-action-copy'

describe('deploy action copy', () => {
    it('cancel says what aborts and what can undo it', () => {
        const queued = cancelDialogCopy({ id: 'abcdef12', status: 'queued' })
        expect(queued.description).toContain('still queued')
        expect(queued.description).toContain('nothing to undo')

        const deploying = cancelDialogCopy({
            id: 'abcdef12',
            status: 'deploying',
            previousSuccessfulId: '12345678',
        })
        expect(deploying.description).toContain('stops the rollout')
        expect(deploying.description).toContain(
            'previous successful deployment (12345678) stays live'
        )
        expect(deploying.description).toContain(
            'redeploy from the service page'
        )
    })

    it('restart keeps the failed run and names redeploy/rollback as the way back', () => {
        const copy = restartToastCopy({ id: 'abcdef12' })
        expect(copy.title).toContain('abcdef12')
        expect(copy.description).toContain('earlier run and its logs stay')
        expect(copy.description).toContain('roll back or redeploy')
    })

    it('rollback toast points at redeploy latest, not another rollback', () => {
        const copy = rollbackToastCopy({ restoredId: 'abcdef12' })
        expect(copy.title).toContain('abcdef12')
        expect(copy.description).toContain('redeploy the latest code')
        expect(ROLLBACK_NO_TARGET).toContain('no earlier successful deployment')
        expect(ROLLBACK_UNDO_HINT).toContain('redeploy the latest code')
    })

    it('secret saves say the API still returns values and undo means re-entering them', () => {
        expect(SECRET_COPY.savedDescription).toContain('in clear')
        expect(SECRET_COPY.savedDescription).toContain('next deploy')
        expect(SECRET_COPY.savedDescription).toContain('re-entering')
        expect(SECRET_COPY.valueNeverShown).toContain('returns these values')
    })

    it('a failed run names the version that is still serving', () => {
        const copy = stillServingCopy({
            failedId: 'ffffffff-0000-7000-8000-000000000001',
            servingId: 'aaaaaaaa-0000-7000-8000-000000000001',
            servingCommit: 'aaa1111',
        })
        expect(copy.title).toContain('still serving aaa1111')
        expect(copy.title).toContain('failed')
        expect(copy.description).toContain('keeps serving')
        expect(copy.description).toContain('redeploy or roll back')
    })
})
