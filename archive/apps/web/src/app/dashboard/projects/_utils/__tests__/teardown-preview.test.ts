import { describe, expect, it } from 'vitest'

import {
    NOT_REPORTED,
    deleteConfirmationMatches,
    teardownFacts,
} from '../teardown-preview'

describe('teardownFacts', () => {
    it('marks containers and volumes as not reported instead of guessing', () => {
        const facts = teardownFacts({})
        const containers = facts.find((f) => f.key === 'containers')
        const volumes = facts.find((f) => f.key === 'volumes')

        expect(containers?.value).toBe(NOT_REPORTED)
        expect(containers?.reported).toBe(false)
        expect(volumes?.value).toBe(NOT_REPORTED)
        expect(volumes?.reported).toBe(false)
    })

    it('lists recorded domains and linked environments', () => {
        const facts = teardownFacts({
            domains: ['api.example.com', 'www.example.com'],
            environments: ['production', 'staging'],
        })

        expect(facts.find((f) => f.key === 'routes')?.value).toBe(
            'api.example.com, www.example.com'
        )
        expect(facts.find((f) => f.key === 'environments')?.value).toBe(
            'production, staging'
        )
    })

    it('says "none recorded" for empty domain/environment data', () => {
        const facts = teardownFacts({ domains: [], environments: [] })

        expect(facts.find((f) => f.key === 'routes')?.value).toBe(
            'None recorded'
        )
        expect(facts.find((f) => f.key === 'environments')?.value).toBe(
            'None linked'
        )
    })

    it('reports the preview count only when the read model answered', () => {
        const known = teardownFacts({ previews: 2 }).find(
            (f) => f.key === 'previews'
        )
        const unknown = teardownFacts({ previews: null }).find(
            (f) => f.key === 'previews'
        )

        expect(known).toMatchObject({ value: '2', reported: true })
        expect(unknown).toMatchObject({
            value: NOT_REPORTED,
            reported: false,
        })
    })
})

describe('deleteConfirmationMatches', () => {
    it('requires the exact service name', () => {
        expect(deleteConfirmationMatches('api', 'api')).toBe(true)
        expect(deleteConfirmationMatches(' api ', 'api')).toBe(true)
        expect(deleteConfirmationMatches('API', 'api')).toBe(false)
        expect(deleteConfirmationMatches('', 'api')).toBe(false)
    })

    it('never matches an empty name', () => {
        expect(deleteConfirmationMatches('', '')).toBe(false)
        expect(deleteConfirmationMatches('   ', '  ')).toBe(false)
    })
})
