import { describe, expect, it } from 'vitest'

import {
    environmentPlacementAllows,
    placementNamesOf,
} from './environment-placement'

describe('environment placement (group_service_environments)', () => {
    it('allows every project environment when the service made no choice', () => {
        expect(environmentPlacementAllows([], 'production')).toBe(true)
        expect(environmentPlacementAllows([], 'staging')).toBe(true)
    })

    it('allows a service to deploy into an environment it opted into', () => {
        expect(
            environmentPlacementAllows(['production', 'staging'], 'staging')
        ).toBe(true)
    })

    it('refuses a deploy outside the service placement', () => {
        expect(
            environmentPlacementAllows(
                ['production', 'staging'],
                'preview-pr-1'
            )
        ).toBe(false)
    })

    it('is case-sensitive: a name is the stored label, not a slug', () => {
        expect(environmentPlacementAllows(['Production'], 'production')).toBe(
            false
        )
    })

    it('collapses duplicate declaration names for the read', () => {
        expect(
            placementNamesOf([{ name: 'staging' }, { name: 'production' }])
        ).toEqual(['staging', 'production'])
        expect(
            placementNamesOf([{ name: 'staging' }, { name: 'staging' }])
        ).toEqual(['staging'])
    })
})
