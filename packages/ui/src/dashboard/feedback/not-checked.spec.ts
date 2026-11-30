import { describe, expect, it } from 'vitest'

import { listSources } from './not-checked'

describe('listSources', () => {
    it('joins one, two and many names as a sentence', () => {
        expect(listSources(['releases'])).toBe('releases')
        expect(listSources(['releases', 'fleet'])).toBe('releases and fleet')
        expect(listSources(['releases', 'fleet', 'edge'])).toBe(
            'releases, fleet and edge'
        )
    })
    it('is empty for nothing', () => {
        expect(listSources([])).toBe('')
    })
})
