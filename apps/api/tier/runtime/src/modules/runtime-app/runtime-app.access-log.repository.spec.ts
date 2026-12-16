import { describe, expect, it } from 'vitest'

import {
    hostMatchersOf,
    serviceDomainHost,
} from './runtime-app.access-log.repository'

describe('access-log repository host attribution helpers', () => {
    it('builds request hosts from service domain mappings', () => {
        expect(serviceDomainHost('api', 'Example.com.')).toBe('api.example.com')
        expect(serviceDomainHost(null, 'example.com')).toBe('example.com')
        expect(serviceDomainHost('', 'example.com')).toBe('example.com')
        expect(serviceDomainHost('*', 'preview.example.com')).toBe(
            '*.preview.example.com'
        )
    })

    it('normalizes and deduplicates host matchers', () => {
        expect(
            hostMatchersOf({
                exactHosts: ['API.example.com', 'api.example.com'],
                wildcardSuffixes: ['Preview.example.com'],
            })
        ).toEqual({
            exactHosts: ['api.example.com'],
            wildcardSuffixes: ['preview.example.com'],
        })
    })
})
