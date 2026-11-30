import { describe, expect, it } from 'vitest'

import { splitDetail } from '../inbox-detail'

describe('splitDetail', () => {
    it('turns an ISO expiry into a time part, not prose', () => {
        expect(
            splitDetail(
                'Ada · 1/2 · expires 2026-10-25T14:22:00.000Z'
            )
        ).toEqual([
            { kind: 'text', text: 'Ada · 1/2 · expires ' },
            { kind: 'time', iso: '2026-10-25T14:22:00.000Z' },
        ])
    })

    it('finds a timestamp inside parentheses and keeps the punctuation', () => {
        expect(
            splitDetail(
                'No report for 12 min (last: 2026-10-25T13:00:00.000Z). The registry still lists it as active.'
            )
        ).toEqual([
            { kind: 'text', text: 'No report for 12 min (last: ' },
            { kind: 'time', iso: '2026-10-25T13:00:00.000Z' },
            {
                kind: 'text',
                text: '). The registry still lists it as active.',
            },
        ])
    })

    it('leaves prose without a timestamp as one part', () => {
        expect(splitDetail('provider edge.example.net')).toEqual([
            { kind: 'text', text: 'provider edge.example.net' },
        ])
    })

    it('returns nothing for an empty detail', () => {
        expect(splitDetail('')).toEqual([])
    })
})
