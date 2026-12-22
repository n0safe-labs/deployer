import { describe, expect, it } from 'vitest'

import {
    scrollTopForRow,
    TREE_OVERSCAN,
    TREE_ROW_HEIGHT,
    TREE_VIRTUALIZE_ABOVE,
    treeRowWindow,
} from './window'

describe('treeRowWindow', () => {
    it('starts at the top with an overscan slice and exact spacers', () => {
        const result = treeRowWindow({
            count: 500,
            scrollTop: 0,
            viewportHeight: 440,
        })
        const visibleCount = Math.ceil(440 / TREE_ROW_HEIGHT)
        expect(result.start).toBe(0)
        expect(result.end).toBe(visibleCount + TREE_OVERSCAN)
        expect(result.top).toBe(0)
        expect(result.totalHeight).toBe(500 * TREE_ROW_HEIGHT)
        expect(result.bottom).toBe(
            result.totalHeight - result.end * TREE_ROW_HEIGHT
        )
    })

    it('moves the slice with the scroll offset', () => {
        const result = treeRowWindow({
            count: 500,
            scrollTop: 44 * 50,
            viewportHeight: 440,
            overscan: 2,
        })
        expect(result.start).toBe(48)
        expect(result.end).toBe(62)
        expect(result.top).toBe(48 * TREE_ROW_HEIGHT)
    })

    it('clamps scrollTop past the end and the slice at the item count', () => {
        const result = treeRowWindow({
            count: 120,
            scrollTop: 999_999,
            viewportHeight: 440,
        })
        expect(result.end).toBe(120)
        expect(result.bottom).toBe(0)
        expect(result.start).toBeGreaterThan(0)
    })

    it('returns no rows for an empty list and keeps a one-row viewport non-empty', () => {
        expect(
            treeRowWindow({ count: 0, scrollTop: 0, viewportHeight: 400 })
        ).toEqual({ start: 0, end: 0, top: 0, bottom: 0, totalHeight: 0 })

        const tiny = treeRowWindow({
            count: 3,
            scrollTop: 0,
            viewportHeight: 0,
        })
        expect(tiny.start).toBe(0)
        expect(tiny.end).toBe(3)
    })

    it('virtualizes only above the disclosed row threshold', () => {
        expect(TREE_VIRTUALIZE_ABOVE).toBe(100)
        expect(TREE_ROW_HEIGHT).toBe(44)
    })
})

describe('scrollTopForRow', () => {
    it('scrolls up to a row above the viewport and down to a row below it', () => {
        expect(
            scrollTopForRow({
                index: 2,
                count: 100,
                viewportHeight: 440,
                currentScrollTop: 44 * 20,
            })
        ).toBe(44 * 2)
        expect(
            scrollTopForRow({
                index: 50,
                count: 100,
                viewportHeight: 440,
                currentScrollTop: 0,
            })
        ).toBe(44 * 51 - 440)
    })

    it('leaves the scroll position alone when the row is already visible', () => {
        expect(
            scrollTopForRow({
                index: 12,
                count: 100,
                viewportHeight: 440,
                currentScrollTop: 44 * 10,
            })
        ).toBe(44 * 10)
    })
})
