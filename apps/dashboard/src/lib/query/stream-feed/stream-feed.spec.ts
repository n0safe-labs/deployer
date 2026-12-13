import { describe, expect, it } from 'vitest'

import { mergeStreamItems } from './stream-feed'

interface Row {
    id: string
    at: string
    text: string
}

const at = (row: Row): string => row.at

describe('mergeStreamItems', () => {
    it('keeps the newest rows in scroll order for a log feed', () => {
        const previous: Row[] = [
            { id: 'a', at: '2026-01-01T00:00:01.000Z', text: 'first' },
            { id: 'b', at: '2026-01-01T00:00:02.000Z', text: 'second' },
        ]
        const incoming: Row[] = [
            { id: 'c', at: '2026-01-01T00:00:03.000Z', text: 'third' },
        ]

        expect(
            mergeStreamItems(previous, incoming, {
                limit: 2,
                at,
                order: 'oldest-first',
            })
        ).toEqual([
            { id: 'b', at: '2026-01-01T00:00:02.000Z', text: 'second' },
            { id: 'c', at: '2026-01-01T00:00:03.000Z', text: 'third' },
        ])
    })

    it('puts a new activity row first and caps the window', () => {
        const previous: Row[] = [
            { id: 'old', at: '2026-01-01T00:00:01.000Z', text: 'old' },
        ]
        const incoming: Row[] = [
            { id: 'new', at: '2026-01-01T00:00:09.000Z', text: 'new' },
        ]

        expect(
            mergeStreamItems(previous, incoming, {
                limit: 2,
                at,
                order: 'newest-first',
            })
        ).toEqual([
            { id: 'new', at: '2026-01-01T00:00:09.000Z', text: 'new' },
            { id: 'old', at: '2026-01-01T00:00:01.000Z', text: 'old' },
        ])
    })

    it('lets the incoming copy of a re-delivered id win', () => {
        const previous: Row[] = [
            { id: 'a', at: '2026-01-01T00:00:01.000Z', text: 'queued' },
        ]
        const incoming: Row[] = [
            { id: 'a', at: '2026-01-01T00:00:01.000Z', text: 'completed' },
        ]

        expect(
            mergeStreamItems(previous, incoming, {
                limit: 10,
                at,
                order: 'oldest-first',
            })
        ).toEqual([
            { id: 'a', at: '2026-01-01T00:00:01.000Z', text: 'completed' },
        ])
    })

    it('does not mutate the arrays it was given', () => {
        const previous: Row[] = [
            { id: 'a', at: '2026-01-01T00:00:01.000Z', text: 'first' },
        ]
        const incoming: Row[] = [
            { id: 'b', at: '2026-01-01T00:00:02.000Z', text: 'second' },
        ]

        mergeStreamItems(previous, incoming, {
            limit: 10,
            at,
            order: 'oldest-first',
        })

        expect(previous.map((row) => row.id)).toEqual(['a'])
        expect(incoming.map((row) => row.id)).toEqual(['b'])
    })
})
