import { describe, expect, it } from 'vitest'

import {
    planHistoryPrune,
    selectHistoryRowsToPrune,
    type PruneableHistoryRow,
} from './scan-history-prune'

const NOW = new Date('2026-12-15T12:00:00.000Z')

function row(
    id: string,
    imageIdentifierNormalized: string,
    createdAt: string
): PruneableHistoryRow {
    return { id, imageIdentifierNormalized, createdAt: new Date(createdAt) }
}

describe('scan history prune', () => {
    it('plans the cutoff from the retention window and clamps non-positive values', () => {
        expect(
            planHistoryPrune({
                now: NOW,
                retentionDays: 30,
                maxEntriesPerImage: 50,
            })
        ).toEqual({
            cutoff: new Date('2026-11-15T12:00:00.000Z'),
            retentionDays: 30,
            maxEntriesPerImage: 50,
        })

        expect(
            planHistoryPrune({
                now: NOW,
                retentionDays: 0,
                maxEntriesPerImage: -5,
            })
        ).toMatchObject({ retentionDays: 1, maxEntriesPerImage: 1 })
    })

    it('deletes expired rows and keeps the newest N per identifier', () => {
        const rows = [
            row('old-a', 'img-a', '2026-01-01T00:00:00.000Z'),
            row('a1', 'img-a', '2026-12-10T00:00:00.000Z'),
            row('a2', 'img-a', '2026-12-11T00:00:00.000Z'),
            row('a3', 'img-a', '2026-12-12T00:00:00.000Z'),
            row('b0', 'img-b', '2026-12-09T00:00:00.000Z'),
            row('b1', 'img-b', '2026-12-10T00:00:00.000Z'),
            row('b2', 'img-b', '2026-12-10T00:00:00.000Z'),
        ]

        const selected = selectHistoryRowsToPrune(rows, {
            now: NOW,
            retentionDays: 30,
            maxEntriesPerImage: 2,
        })

        expect(new Set(selected)).toEqual(new Set(['old-a', 'a1', 'b0']))
    })

    it('breaks same-timestamp ties by descending id', () => {
        const selected = selectHistoryRowsToPrune(
            [
                row('id-a', 'img-a', '2026-12-10T00:00:00.000Z'),
                row('id-b', 'img-a', '2026-12-10T00:00:00.000Z'),
                row('id-c', 'img-a', '2026-12-10T00:00:00.000Z'),
            ],
            { now: NOW, retentionDays: 30, maxEntriesPerImage: 1 }
        )

        expect(selected).toEqual(['id-b', 'id-a'])
    })
})
