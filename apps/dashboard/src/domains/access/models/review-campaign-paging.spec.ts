import { describe, expect, it } from 'vitest'

import {
    flattenReviewCampaigns,
    nextReviewBeforeId,
} from './review-campaign-paging'

const page = (ids: string[], nextBeforeId: string | null) => ({
    items: ids.map((id) => ({ id, name: id })),
    nextBeforeId,
})

describe('review campaign cursor pages', () => {
    it('flattens pages in order and deduplicates boundary repeats', () => {
        expect(
            flattenReviewCampaigns([
                page(['a', 'b'], 'cursor-2'),
                page(['b', 'c'], null),
            ])
        ).toEqual([
            { id: 'a', name: 'a' },
            { id: 'b', name: 'b' },
            { id: 'c', name: 'c' },
        ])
    })

    it('reads no pages as an empty list and maps the cursor honestly', () => {
        expect(flattenReviewCampaigns(undefined)).toEqual([])
        expect(nextReviewBeforeId({ nextBeforeId: 'cursor-2' })).toBe(
            'cursor-2'
        )
        expect(nextReviewBeforeId({ nextBeforeId: null })).toBeUndefined()
    })
})
