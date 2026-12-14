import { describe, expect, it } from 'vitest'

import {
    classifyTriggerFailure,
    deriveSurface,
    isStaleStartedHere,
    parsePhase,
    previousFailure,
    type PhaseName,
} from './surface'

const input = (over: Partial<Parameters<typeof deriveSurface>[0]> = {}) => ({
    configured: false as boolean | undefined,
    phase: 'collecting' as PhaseName | undefined,
    phaseSettled: true,
    triggeredHere: false,
    ...over,
})

describe('deriveSurface', () => {
    it('waits until the server has answered', () => {
        expect(deriveSurface(input({ configured: undefined }))).toBe('loading')
        expect(deriveSurface(input({ phaseSettled: false }))).toBe('loading')
    })

    it('shows the wizard on a fresh node', () => {
        expect(deriveSurface(input())).toBe('wizard')
        expect(deriveSurface(input({ phase: 'awaiting' }))).toBe('wizard')
    })

    it('shows the wizard when the phase cannot be read at all', () => {
        expect(deriveSurface(input({ phase: undefined }))).toBe('wizard')
    })

    it('shows "done" for a node that is already configured', () => {
        expect(deriveSurface(input({ configured: true, phase: 'ready' }))).toBe(
            'done'
        )
        expect(
            deriveSurface(input({ configured: true, phase: undefined }))
        ).toBe('done')
    })

    it.each<PhaseName>(['clustering', 'launching', 'provisioning', 'handover'])(
        'watches a run another session started (%s)',
        (phase) => {
            expect(deriveSurface(input({ phase }))).toBe('running')
        }
    )

    it('lets the operator start again after a failed run', () => {
        expect(deriveSurface(input({ phase: 'failed' }))).toBe('wizard')
    })

    it('keeps the progress view for a run this tab started, even when done', () => {
        expect(
            deriveSurface(
                input({ configured: true, phase: 'ready', triggeredHere: true })
            )
        ).toBe('running')
        expect(
            deriveSurface(input({ configured: undefined, triggeredHere: true }))
        ).toBe('running')
    })
})

describe('previousFailure', () => {
    it('reports a failure this tab did not cause', () => {
        expect(
            previousFailure(
                {
                    phase: 'failed',
                    detail: 'No space left',
                    apiUp: false,
                    apiReady: false,
                },
                false
            )
        ).toBe('No space left')
    })

    it('stays quiet for this tab’s own failure, and for other phases', () => {
        const failed = {
            phase: 'failed' as const,
            detail: 'x',
            apiUp: false,
            apiReady: false,
        }
        expect(previousFailure(failed, true)).toBeNull()
        expect(
            previousFailure({ ...failed, phase: 'collecting' }, false)
        ).toBeNull()
        expect(previousFailure(undefined, false)).toBeNull()
    })
})

describe('parsePhase', () => {
    const detail = {
        phase: 'clustering',
        detail: 'Founding the cluster…',
        apiUp: false,
        apiReady: false,
    }

    it('reads the 200 body (gate open)', () => {
        expect(
            parsePhase({
                status: 'ok',
                info: { setup: { status: 'up', ...detail } },
            })
        ).toMatchObject({ phase: 'clustering' })
    })

    it('reads the 503 body (gate closed)', () => {
        expect(
            parsePhase({
                status: 'error',
                error: { setup: { status: 'down', ...detail } },
            })
        ).toMatchObject({
            phase: 'clustering',
            detail: 'Founding the cluster…',
        })
    })

    it('prefers `details`', () => {
        expect(
            parsePhase({
                details: { setup: { ...detail, phase: 'handover' } },
                info: { setup: detail },
            })
        ).toMatchObject({ phase: 'handover' })
    })

    it('returns null for anything else', () => {
        expect(parsePhase(null)).toBeNull()
        expect(parsePhase('nope')).toBeNull()
        expect(
            parsePhase({ details: { setup: { phase: 'mystery' } } })
        ).toBeNull()
        expect(parsePhase({ status: 'ok' })).toBeNull()
    })
})

describe('classifyTriggerFailure', () => {
    it('recognises a finished install', () => {
        expect(
            classifyTriggerFailure({
                code: 'CONFLICT',
                message: 'Setup is already complete on this node',
            })
        ).toBe('complete')
    })

    it('recognises a run in progress', () => {
        expect(
            classifyTriggerFailure({
                code: 'CONFLICT',
                message: 'Setup is already running on this node',
            })
        ).toBe('running')
    })

    it('recognises a missing claim', () => {
        expect(classifyTriggerFailure({ code: 'FORBIDDEN' })).toBe('claim')
        expect(classifyTriggerFailure({ status: 403 })).toBe('claim')
    })

    it('treats everything else as an ordinary failure', () => {
        expect(classifyTriggerFailure(new Error('boom'))).toBe('other')
        expect(classifyTriggerFailure(undefined)).toBe('other')
    })
})

describe('isStaleStartedHere', () => {
    const base = {
        triggeredHere: true,
        startedThisPage: false,
        configured: false as boolean | undefined,
        phase: 'collecting' as PhaseName | undefined,
        phaseSettled: true,
    }

    it('drops a restored flag when the server is idle on a node that is not configured', () => {
        expect(isStaleStartedHere(base)).toBe(true)
        expect(isStaleStartedHere({ ...base, phase: 'awaiting' })).toBe(true)
    })

    it('keeps the flag mid-install, whichever tab restored it', () => {
        for (const phase of [
            'clustering',
            'launching',
            'provisioning',
            'handover',
        ] as const) {
            expect(isStaleStartedHere({ ...base, phase })).toBe(false)
        }
    })

    it('keeps the flag after a failed run, so the retry stays available', () => {
        expect(isStaleStartedHere({ ...base, phase: 'failed' })).toBe(false)
    })

    it('keeps the flag on a configured node: the progress view owns the hand-off', () => {
        expect(
            isStaleStartedHere({ ...base, configured: true, phase: 'ready' })
        ).toBe(false)
    })

    it('never drops a run this page just started, however idle the phase still reads', () => {
        expect(isStaleStartedHere({ ...base, startedThisPage: true })).toBe(
            false
        )
    })

    it('waits until the server has answered', () => {
        expect(isStaleStartedHere({ ...base, configured: undefined })).toBe(
            false
        )
        expect(isStaleStartedHere({ ...base, phaseSettled: false })).toBe(false)
        expect(isStaleStartedHere({ ...base, triggeredHere: false })).toBe(
            false
        )
    })
})
