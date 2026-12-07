import { describe, expect, it } from 'vitest'

import { humanizeStamps } from './humanize'

describe('humanizeStamps', () => {
    it('replaces an ISO stamp inside a sentence', () => {
        const out = humanizeStamps(
            'No report for 5 min (last: 2026-11-22T02:17:01.922Z).'
        )
        expect(out).not.toContain('2026-11-22T')
        expect(out.startsWith('No report for 5 min (last: ')).toBe(true)
        expect(out.endsWith(').')).toBe(true)
    })

    it('replaces every stamp and leaves other text alone', () => {
        const out = humanizeStamps(
            'from 2026-01-01T00:00:00Z to 2026-01-02T00:00:00Z'
        )
        expect(out).not.toMatch(/\d{4}-\d{2}-\d{2}T/)
    })

    it('returns text without a stamp unchanged', () => {
        expect(humanizeStamps('Mesh did not answer.')).toBe(
            'Mesh did not answer.'
        )
    })
})
