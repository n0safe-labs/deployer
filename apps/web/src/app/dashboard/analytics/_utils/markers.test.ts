import { describe, expect, it } from 'vitest'

import { planRunMarkers } from './markers'

const run = (id: string, createdAt: string, status = 'success') => ({
    id,
    serviceName: 'api',
    status,
    createdAt,
})

const window = {
    start: new Date('2026-10-01T00:00:00Z').getTime(),
    end: new Date('2026-10-01T10:00:00Z').getTime(),
}

describe('planRunMarkers', () => {
    it('places a run by its position in the window', () => {
        const [marker] = planRunMarkers(
            [run('a', '2026-10-01T05:00:00Z')],
            window
        )
        expect(marker?.xPercent).toBe(50)
        expect(marker?.serviceName).toBe('api')
    })
    it('carries the run outcome, so the tick can be toned', () => {
        const [marker] = planRunMarkers(
            [run('a', '2026-10-01T05:00:00Z', 'failed')],
            window
        )
        expect(marker?.status).toBe('failed')
    })
    it('drops runs outside the window instead of clamping them to the edge', () => {
        const markers = planRunMarkers(
            [
                run('old', '2026-09-30T23:00:00Z'),
                run('ok', '2026-10-01T10:00:00Z'),
            ],
            window
        )
        expect(markers.map((m) => m.id)).toEqual(['ok'])
    })
    it('orders markers oldest first and ignores an unparseable timestamp', () => {
        const markers = planRunMarkers(
            [
                run('late', '2026-10-01T09:00:00Z'),
                run('broken', 'not-a-date'),
                run('early', '2026-10-01T01:00:00Z'),
            ],
            window
        )
        expect(markers.map((m) => m.id)).toEqual(['early', 'late'])
    })
    it('accepts a Date, which is what the payload carries', () => {
        const [marker] = planRunMarkers(
            [
                {
                    id: 'a',
                    serviceName: 'api',
                    status: 'success',
                    createdAt: new Date('2026-10-01T05:00:00Z'),
                },
            ],
            window
        )
        expect(marker?.xPercent).toBe(50)
    })
    it('returns nothing for a degenerate window', () => {
        expect(
            planRunMarkers([run('a', '2026-10-01T05:00:00Z')], {
                start: window.end,
                end: window.start,
            })
        ).toEqual([])
    })
})
