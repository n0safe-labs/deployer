import { describe, expect, it } from 'vitest'

import type { FleetActivityItem } from '@deployer/bff-contracts'

import { mergeActivityItems } from './activity-model'

function row(id: string, occurredAt: string, message = id): FleetActivityItem {
    return {
        id,
        source: 'container',
        action: 'start',
        status: 'completed',
        severity: 'info',
        category: 'runtime-event',
        subject: null,
        message,
        progress: null,
        occurredAt,
    }
}

describe('mergeActivityItems', () => {
    it('puts the newest engine event first', () => {
        const merged = mergeActivityItems(
            [row('old', '2026-01-01T00:00:01.000Z')],
            [row('new', '2026-01-01T00:00:03.000Z')]
        )

        expect(merged.map((item) => item.id)).toEqual(['new', 'old'])
    })

    it('keeps one copy when a reconnect re-delivers a row', () => {
        const merged = mergeActivityItems(
            [row('a', '2026-01-01T00:00:01.000Z', 'started')],
            [row('a', '2026-01-01T00:00:01.000Z', 'completed')]
        )

        expect(merged).toHaveLength(1)
        expect(merged[0]?.message).toBe('completed')
    })

    it('caps the window without dropping the freshest row', () => {
        const merged = mergeActivityItems(
            [row('a', '2026-01-01T00:00:01.000Z')],
            [
                row('b', '2026-01-01T00:00:02.000Z'),
                row('c', '2026-01-01T00:00:03.000Z'),
            ],
            2
        )

        expect(merged.map((item) => item.id)).toEqual(['c', 'b'])
    })
})
