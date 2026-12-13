import { describe, expect, it } from 'vitest'

import { phraseMatches } from './confirm'

describe('phraseMatches', () => {
    it('needs nothing typed when there is no phrase', () => {
        expect(phraseMatches('', undefined)).toBe(true)
    })
    it('requires an exact match, ignoring surrounding spaces', () => {
        expect(phraseMatches('api-gateway', 'api-gateway')).toBe(true)
        expect(phraseMatches('  api-gateway ', 'api-gateway')).toBe(true)
        expect(phraseMatches('api-gatewa', 'api-gateway')).toBe(false)
        expect(phraseMatches('API-GATEWAY', 'api-gateway')).toBe(false)
        expect(phraseMatches('', 'api-gateway')).toBe(false)
    })
})
