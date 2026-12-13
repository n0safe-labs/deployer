import { describe, expect, it } from 'vitest'

import { clampOffset, pageRange, rangeLabel } from './pagination-model'

describe('pageRange + rangeLabel', () => {
    it('describes a middle page', () => {
        const range = pageRange({ offset: 20, limit: 20, total: 133 })
        expect(rangeLabel(range)).toBe('21–40 of 133')
        expect(range.hasPrev).toBe(true)
        expect(range.hasNext).toBe(true)
        expect(range.prevOffset).toBe(0)
        expect(range.nextOffset).toBe(40)
    })

    it('shortens the last page', () => {
        const range = pageRange({ offset: 120, limit: 20, total: 133 })
        expect(rangeLabel(range)).toBe('121–133 of 133')
        expect(range.hasNext).toBe(false)
    })

    it('describes the first page', () => {
        const range = pageRange({ offset: 0, limit: 20, total: 133 })
        expect(rangeLabel(range)).toBe('1–20 of 133')
        expect(range.hasPrev).toBe(false)
    })

    it('says No results for an empty list', () => {
        const range = pageRange({ offset: 0, limit: 20, total: 0 })
        expect(rangeLabel(range)).toBe('No results')
        expect(range.hasNext).toBe(false)
        expect(range.hasPrev).toBe(false)
    })

    it('groups thousands', () => {
        expect(
            rangeLabel(pageRange({ offset: 1000, limit: 50, total: 12345 }))
        ).toBe('1,001–1,050 of 12,345')
    })

    it('works without a total: a full page may have a next, a short one does not', () => {
        const full = pageRange({ offset: 0, limit: 20, count: 20 })
        expect(rangeLabel(full)).toBe('1–20')
        expect(full.hasNext).toBe(true)
        const short = pageRange({ offset: 20, limit: 20, count: 7 })
        expect(rangeLabel(short)).toBe('21–27')
        expect(short.hasNext).toBe(false)
        expect(rangeLabel(pageRange({ offset: 0, limit: 20, count: 0 }))).toBe(
            'No results'
        )
    })

    it('never goes below the first row on prev', () => {
        expect(pageRange({ offset: 5, limit: 20, total: 50 }).prevOffset).toBe(
            0
        )
    })
})

describe('clampOffset', () => {
    it('keeps a valid offset', () => {
        expect(clampOffset(40, 20, 133)).toBe(40)
    })
    it('pulls an offset past the end back to the last page', () => {
        expect(clampOffset(200, 20, 133)).toBe(120)
        expect(clampOffset(40, 20, 40)).toBe(20)
    })
    it('is zero for an empty list and for garbage', () => {
        expect(clampOffset(40, 20, 0)).toBe(0)
        expect(clampOffset(-5, 20, undefined)).toBe(0)
    })
})
