import { describe, expect, it } from 'vitest'

import {
    compareRuntimeLogHistoryCursors,
    decodeRuntimeLogHistoryCursor,
    encodeRuntimeLogHistoryCursor,
} from './index'

describe('runtime log history cursor', () => {
    it('round-trips an occurredAt + id and normalizes the instant', () => {
        const cursor = encodeRuntimeLogHistoryCursor({
            at: '2026-01-01T00:00:01.123Z',
            id: '00000000-0000-4000-8000-000000000001',
        })
        expect(cursor.startsWith('hist_')).toBe(true)
        expect(decodeRuntimeLogHistoryCursor(cursor)).toEqual({
            at: '2026-01-01T00:00:01.123Z',
            atMs: Date.parse('2026-01-01T00:00:01.123Z'),
            id: '00000000-0000-4000-8000-000000000001',
        })
    })

    it('rejects malformed, empty, foreign and oversized cursors', () => {
        for (const raw of [
            '',
            'cur_1',
            'hist_',
            'hist_!!!',
            'hist_' + Buffer.from('not json').toString('base64url'),
            'hist_' +
                Buffer.from(JSON.stringify(['not-a-date', 'id'])).toString(
                    'base64url'
                ),
            'hist_' +
                Buffer.from(JSON.stringify(['2026-01-01T00:00:00Z'])).toString(
                    'base64url'
                ),
            'hist_' +
                Buffer.from(
                    JSON.stringify(['2026-01-01T00:00:00Z', ''])
                ).toString('base64url'),
            `hist_${'a'.repeat(600)}`,
        ]) {
            expect(decodeRuntimeLogHistoryCursor(raw), raw).toBeNull()
        }
    })

    it('orders by instant then id', () => {
        const a = { atMs: 1, id: 'a' }
        const b = { atMs: 1, id: 'b' }
        const c = { atMs: 2, id: 'a' }
        expect(compareRuntimeLogHistoryCursors(a, b)).toBeLessThan(0)
        expect(compareRuntimeLogHistoryCursors(c, b)).toBeGreaterThan(0)
        expect(compareRuntimeLogHistoryCursors(a, a)).toBe(0)
    })
})
