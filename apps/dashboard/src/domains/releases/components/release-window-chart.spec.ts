import { describe, expect, it } from 'vitest'

import {
    axisClock,
    clockUtc,
    EVENTS_NOT_CHECKED_TEXT,
    EVENTS_TRUNCATED_TEXT,
    eventFraction,
    eventKindWords,
    eventMarkerLabel,
    foldBreakdown,
    GROUPING_OPTIONS,
    GROUPING_VALUES,
    groupingLabel,
    groupingWords,
    laneMessage,
    markerTone,
    NO_EVENTS_TEXT,
    outcomeWords,
    type ReleaseBreakdownRow,
} from '../models'

const row = (
    key: string,
    releases: number,
    rollbacks: number
): ReleaseBreakdownRow => ({ key, label: key, releases, rollbacks })

describe('grouping control', () => {
    it('lists the five dimensions the contract accepts, with human labels', () => {
        expect(GROUPING_VALUES).toEqual([
            'service',
            'project',
            'environment',
            'status',
            'day',
        ])
        expect(GROUPING_OPTIONS.map((option) => option.label)).toEqual([
            'Service',
            'Project',
            'Environment',
            'Status',
            'Day',
        ])
    })

    it('names the grouping in a header and in a sentence', () => {
        expect(groupingLabel('environment')).toBe('Environment')
        expect(groupingWords('environment')).toBe('environment')
        expect(groupingWords('day')).toBe('day')
    })
})

describe('foldBreakdown', () => {
    it('keeps every row when the list fits', () => {
        const rows = [row('a', 3, 1), row('b', 2, 0)]
        expect(foldBreakdown(rows)).toEqual(rows)
    })

    it('folds the rows past the limit into one Other row that sums both counts', () => {
        const rows = Array.from({ length: 14 }, (_, index) =>
            row(`k${String(index)}`, index + 1, index)
        )
        const folded = foldBreakdown(rows)
        expect(folded).toHaveLength(13)
        expect(folded[12]).toEqual({
            key: '__other',
            label: 'Other',
            releases: 13 + 14,
            rollbacks: 12 + 13,
        })
        expect(folded.slice(0, 12)).toEqual(rows.slice(0, 12))
    })

    it('honours an explicit limit', () => {
        const rows = [row('a', 1, 0), row('b', 2, 1), row('c', 3, 2)]
        expect(foldBreakdown(rows, 2)[2]).toEqual({
            key: '__other',
            label: 'Other',
            releases: 3,
            rollbacks: 2,
        })
    })
})

describe('marker tones', () => {
    it('tones a held event positive, a failed one destructive, a cancelled one muted', () => {
        expect(markerTone('success')).toBe('positive')
        expect(markerTone('completed')).toBe('positive')
        expect(markerTone('failed')).toBe('destructive')
        expect(markerTone('cancelled')).toBe('muted')
    })

    it('keeps anything still moving live, and never guesses an unknown outcome as success', () => {
        for (const outcome of [
            'pending',
            'queued',
            'building',
            'deploying',
            'in_progress',
            'awaiting_approval',
            'something_new',
        ]) {
            expect(markerTone(outcome)).toBe('live')
        }
    })
})

describe('event words', () => {
    it('reads outcomes as a person would', () => {
        expect(outcomeWords('success')).toBe('succeeded')
        expect(outcomeWords('in_progress')).toBe('in progress')
        expect(outcomeWords('some_future_status')).toBe('some future status')
    })

    it('names the kind', () => {
        expect(eventKindWords('deploy')).toBe('Deploy')
        expect(eventKindWords('rollback')).toBe('Rollback')
    })

    it('builds the accessible marker label', () => {
        expect(
            eventMarkerLabel({
                kind: 'deploy',
                label: 'api-gateway',
                outcome: 'success',
                at: '2026-09-03T14:03:00.000Z',
            })
        ).toBe('deploy api-gateway, succeeded, 14:03')
    })
})

describe('clock labels', () => {
    it('renders UTC hours and minutes, and a readable fallback for garbage', () => {
        expect(clockUtc('2026-09-03T14:03:00.000Z')).toBe('14:03')
        expect(clockUtc('not-a-time')).toBe('unknown time')
    })

    it('switches to a date once the window is longer than two days', () => {
        expect(axisClock('2026-09-03T14:03:00.000Z', 1_000)).toBe('14:03')
        expect(axisClock('2026-09-03T14:03:00.000Z', 7 * 86_400_000)).toBe(
            'Sep 3'
        )
        expect(axisClock('not-a-time', 1_000)).toBe('—')
    })
})

describe('eventFraction', () => {
    const first = Date.parse('2026-09-03T00:00:00.000Z')
    const last = Date.parse('2026-09-03T10:00:00.000Z')

    it('places an event across the window and clamps outside it', () => {
        expect(eventFraction('2026-09-03T05:00:00.000Z', first, last)).toBe(0.5)
        expect(eventFraction('2026-09-02T00:00:00.000Z', first, last)).toBe(0)
        expect(eventFraction('2026-09-04T00:00:00.000Z', first, last)).toBe(1)
    })

    it('pins a single bucket to the middle and refuses an unreadable time', () => {
        expect(eventFraction('2026-09-03T05:00:00.000Z', first, first)).toBe(
            0.5
        )
        expect(eventFraction('not-a-time', first, last)).toBeNull()
    })
})

describe('laneMessage', () => {
    it('says not checked — with the reason — instead of no events', () => {
        const message = laneMessage({
            eventsChecked: false,
            eventCount: 0,
            eventsTruncated: false,
        })
        expect(message).toBe(EVENTS_NOT_CHECKED_TEXT)
        expect(message).not.toContain(NO_EVENTS_TEXT)
        expect(message).toContain('the runtime did not answer')
    })

    it('says when a checked lane is empty', () => {
        expect(
            laneMessage({
                eventsChecked: true,
                eventCount: 0,
                eventsTruncated: false,
            })
        ).toBe(NO_EVENTS_TEXT)
    })

    it('says when the lane is the newest slice', () => {
        expect(
            laneMessage({
                eventsChecked: true,
                eventCount: 300,
                eventsTruncated: true,
            })
        ).toBe(EVENTS_TRUNCATED_TEXT)
    })

    it('says nothing when the lane is complete and non-empty', () => {
        expect(
            laneMessage({
                eventsChecked: true,
                eventCount: 12,
                eventsTruncated: false,
            })
        ).toBeNull()
    })
})
