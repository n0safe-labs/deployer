import { describe, expect, it } from 'vitest'

import { retentionPayload, seedRetention } from '../retention'

describe('seedRetention', () => {
    it('keeps an absent policy absent instead of turning it into `false`', () => {
        expect(seedRetention(null)).toEqual({
            maxSuccessfulDeployments: '',
            keepArtifacts: 'unset',
            autoCleanup: 'unset',
        })
        expect(seedRetention({})).toEqual({
            maxSuccessfulDeployments: '',
            keepArtifacts: 'unset',
            autoCleanup: 'unset',
        })
    })

    it('reads stored booleans as on/off', () => {
        expect(
            seedRetention({ autoCleanup: false, keepArtifacts: true })
        ).toMatchObject({ autoCleanup: 'off', keepArtifacts: 'on' })
    })
})

describe('retentionPayload', () => {
    it('is omitted when the retention block is unchanged', () => {
        const stored = {
            maxSuccessfulDeployments: 3,
            keepArtifacts: true,
            autoCleanup: true,
        }

        expect(retentionPayload(stored, seedRetention(stored))).toBeUndefined()
        // An edit to an unrelated field reuses the same seeded draft.
        expect(retentionPayload(null, seedRetention(null))).toBeUndefined()
    })

    it('writes an explicit off', () => {
        const draft = seedRetention(null)
        draft.autoCleanup = 'off'

        expect(retentionPayload(null, draft)).toEqual({ autoCleanup: false })
    })

    it('keeps off when only the limit changes', () => {
        const stored = { maxSuccessfulDeployments: 2, autoCleanup: false }
        const draft = seedRetention(stored)
        draft.maxSuccessfulDeployments = '10'

        expect(retentionPayload(stored, draft)).toEqual({
            maxSuccessfulDeployments: 10,
            autoCleanup: false,
        })
    })

    it('clears a stored opt-out when the operator returns to the default', () => {
        const stored = { autoCleanup: false, maxSuccessfulDeployments: 2 }
        const draft = seedRetention(stored)
        draft.autoCleanup = 'unset'

        // Omitted keys replace the object, so "default" really clears the flag.
        expect(retentionPayload(stored, draft)).toEqual({
            maxSuccessfulDeployments: 2,
        })
    })
})
