import { describe, expect, it } from 'vitest'

import { LIST_WINDOW_SIZE, listWindow } from './list-window'

const rows = Array.from({ length: 250 }, (_, index) => ({ id: index }))

describe('listWindow', () => {
    it('leaves lists at or under the window untouched', () => {
        const small = rows.slice(0, 100)
        const view = listWindow(small)
        expect(view.rows).toHaveLength(100)
        expect(view).toEqual({
            rows: small,
            total: 100,
            shown: 100,
            hidden: 0,
            hasMore: false,
            limit: 100,
            nextLimit: 100,
        })
    })

    it('bounds a large fixed array and exposes the next incremental limit', () => {
        const view = listWindow(rows, LIST_WINDOW_SIZE)
        expect(view.rows).toHaveLength(100)
        expect(view.rows[0]).toBe(rows[0])
        expect(view.total).toBe(250)
        expect(view.hidden).toBe(150)
        expect(view.hasMore).toBe(true)
        expect(view.nextLimit).toBe(200)
    })

    it('clamps the next limit at the total and handles degenerate limits', () => {
        expect(listWindow(rows, 200).nextLimit).toBe(250)
        expect(listWindow(rows, 250).hasMore).toBe(false)
        expect(listWindow(rows, 0).rows).toHaveLength(1)
        expect(listWindow([], 0)).toMatchObject({
            total: 0,
            shown: 0,
            hasMore: false,
            nextLimit: 0,
        })
    })
})
