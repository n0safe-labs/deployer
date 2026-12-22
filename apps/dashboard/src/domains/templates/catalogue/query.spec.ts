import { describe, expect, it } from 'vitest'

import {
    clampTemplatePage,
    isTemplateBrowsePageOutOfRange,
    TEMPLATE_PAGE_SIZE,
    templateBrowseInput,
    templateBrowseTotalsLabel,
} from './query'

const base = {
    q: '',
    category: 'all',
    kind: 'all' as const,
    provider: 'all',
    runtime: 'all',
    sort: 'popular' as const,
    verifiedOnly: 'all' as const,
    page: 1,
}

describe('templateBrowseInput', () => {
    it('omits defaults and trims the search', () => {
        expect(templateBrowseInput(base)).toEqual({
            sort: 'popular',
            page: 1,
            pageSize: TEMPLATE_PAGE_SIZE,
        })
        expect(
            templateBrowseInput({
                ...base,
                q: '  n8n ',
                category: 'automation',
                kind: 'app',
                provider: 'registry',
                runtime: 'container',
                sort: 'name',
                verifiedOnly: 'verified',
                page: 3,
            })
        ).toEqual({
            q: 'n8n',
            category: 'automation',
            kind: 'app',
            provider: 'registry',
            runtime: 'container',
            verifiedOnly: true,
            sort: 'name',
            page: 3,
            pageSize: 12,
        })
    })
})

describe('template page helpers', () => {
    it('clamps pages into the server answer', () => {
        expect(clampTemplatePage(2, 3)).toBe(2)
        expect(clampTemplatePage(99, 3)).toBe(3)
        expect(clampTemplatePage(0, 3)).toBe(1)
        expect(clampTemplatePage(2, 0)).toBe(1)
    })

    it('flags only a past-the-end page on a non-empty catalogue', () => {
        expect(isTemplateBrowsePageOutOfRange(4, 25, 3)).toBe(true)
        expect(isTemplateBrowsePageOutOfRange(3, 25, 3)).toBe(false)
        expect(isTemplateBrowsePageOutOfRange(2, 0, 0)).toBe(false)
    })

    it('labels the page with the server total', () => {
        expect(templateBrowseTotalsLabel(2, 3, 25)).toBe(
            'Page 2 of 3 · 25 templates'
        )
        expect(templateBrowseTotalsLabel(9, 1, 1)).toBe(
            'Page 1 of 1 · 1 template'
        )
    })
})
