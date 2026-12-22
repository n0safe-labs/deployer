import { describe, expect, it } from 'vitest'

import { describeState, type StateFacts } from './describe-state'

const base: StateFacts = {
    setHere: false,
    enforcedHere: false,
    lockedBy: null,
    from: null,
    hasValue: false,
    hasDefault: false,
    adds: null,
    ownText: null,
    lens: null,
    lensScoped: false,
    reason: null,
    isGroup: true,
}

const facts = (patch: Partial<StateFacts>): StateFacts => ({
    ...base,
    ...patch,
})

describe('describeState', () => {
    it('says a value from above is inherited and names where it comes from', () => {
        const state = describeState(facts({ hasValue: true, from: 'Acme' }))
        expect(state).toMatchObject({
            kind: 'inherited',
            glyph: 'ring',
            rule: 'none',
            word: 'From Acme',
            detail: null,
        })
    })

    it('says the platform default is the platform default', () => {
        const state = describeState(facts({ hasDefault: true }))
        expect(state.word).toBe('Platform default')
        expect(state.detail).toBe('Change it here to set your own.')
    })

    it('says nothing is set when there is no value and no default', () => {
        expect(describeState(facts({}))).toMatchObject({
            kind: 'unset',
            glyph: 'dash',
            word: 'Not set',
        })
    })

    it('marks a value set here with a dot and the green rule', () => {
        expect(
            describeState(facts({ setHere: true, hasValue: true }))
        ).toMatchObject({
            kind: 'own',
            glyph: 'dot',
            rule: 'live',
            word: 'Set here',
        })
    })

    it('marks a value locked here with a square, the ink rule and the sentence', () => {
        const state = describeState(
            facts({ setHere: true, enforcedHere: true, hasValue: true })
        )
        expect(state).toMatchObject({
            kind: 'locked-here',
            glyph: 'square',
            rule: 'ink',
            word: 'Locked here',
            detail: 'Locked for everything below.',
        })
    })

    it('marks a value locked above with a padlock and says who can change it', () => {
        const state = describeState(
            facts({ hasValue: true, from: 'Acme', lockedBy: 'Acme' })
        )
        expect(state).toMatchObject({
            kind: 'locked-above',
            glyph: 'lock',
            rule: 'ink',
            word: 'Locked by Acme',
            detail: 'Only Acme can change it.',
        })
    })

    it('lets a lock above win over a value set here', () => {
        expect(
            describeState(
                facts({ setHere: true, hasValue: true, lockedBy: 'Acme' })
            ).kind
        ).toBe('locked-above')
    })

    it('explains a list that adds up across levels', () => {
        const state = describeState(
            facts({
                setHere: true,
                hasValue: true,
                adds: [{ from: 'Acme', text: 'eu-west' }],
                ownText: 'eu-central',
            })
        )
        expect(state.detail).toBe(
            'Adds up with Acme: eu-west. This group adds eu-central.'
        )
    })

    it('says an environment follows everywhere when it has no value of its own', () => {
        const state = describeState(
            facts({ hasValue: true, from: 'Acme', lens: 'staging' })
        )
        expect(state.detail).toBe('Staging follows everywhere.')
    })

    it('says a value scoped to an environment applies to it only', () => {
        const state = describeState(
            facts({
                setHere: true,
                hasValue: true,
                lens: 'staging',
                lensScoped: true,
            })
        )
        expect(state.detail).toBe('Applies to staging only.')
    })

    it('shows the reason a setting is unavailable in place of the detail', () => {
        const state = describeState(
            facts({
                hasDefault: true,
                reason: 'Set the domain first. The DNS provider writes records for it.',
            })
        )
        expect(state.detail).toBe(
            'Set the domain first. The DNS provider writes records for it.'
        )
    })

    it('reads word and detail as one sentence for assistive tech', () => {
        expect(
            describeState(
                facts({ setHere: true, enforcedHere: true, hasValue: true })
            ).announce
        ).toBe('Locked here. Locked for everything below.')
    })

    it('names a service as a service', () => {
        const state = describeState(
            facts({
                isGroup: false,
                setHere: true,
                hasValue: true,
                adds: [{ from: 'Payments', text: 'a' }],
                ownText: 'b',
            })
        )
        expect(state.detail).toBe(
            'Adds up with Payments: a. This service adds b.'
        )
    })

    it('mentions narrowing groups and a stored-value violation in the detail', () => {
        expect(
            describeState(
                facts({
                    hasValue: true,
                    from: 'Acme',
                    narrowedBy: 'Acme, Payments',
                    violation:
                        'api holds "blue-green" for Rollout strategy, which acme does not allow.',
                })
            ).detail
        ).toContain('Choices are limited by Acme, Payments.')
        expect(
            describeState(
                facts({
                    hasValue: true,
                    from: 'Acme',
                    narrowedBy: 'Acme, Payments',
                    violation:
                        'api holds "blue-green" for Rollout strategy, which acme does not allow.',
                })
            ).detail
        ).toContain('which acme does not allow')
    })
})
