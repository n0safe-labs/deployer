import { describe, expect, it } from 'vitest'

import {
    OUTAGE_FAILURE_THRESHOLD,
    OUTAGE_WINDOW_MS,
    OutageTracker,
    gatewayStatusOf,
} from './api-outage'

function trackerAt(clock: { now: number }): OutageTracker {
    return new OutageTracker(() => clock.now)
}

describe('OutageTracker', () => {
    it('needs two gateway failures before calling an outage', () => {
        const clock = { now: 1_000 }
        const tracker = trackerAt(clock)

        expect(tracker.record(502)).toBe(false)
        clock.now += 1_000
        expect(tracker.record(504)).toBe(true)
    })

    it('ignores statuses that are not gateway failures', () => {
        const clock = { now: 0 }
        const tracker = trackerAt(clock)

        expect(tracker.record(401)).toBe(false)
        expect(tracker.record(500)).toBe(false)
        clock.now += 1_000
        expect(tracker.record(200)).toBe(false)
        expect(tracker.record(502)).toBe(false)
    })

    it('forgets a failure once it is 20s old', () => {
        const clock = { now: 0 }
        const tracker = trackerAt(clock)

        expect(tracker.record(503)).toBe(false)
        clock.now = OUTAGE_WINDOW_MS
        expect(tracker.record(504)).toBe(false)
        clock.now = OUTAGE_WINDOW_MS + 1
        expect(tracker.record(502)).toBe(true)
    })

    it('counts a failure one millisecond inside the window', () => {
        const clock = { now: 0 }
        const tracker = trackerAt(clock)

        expect(tracker.record(503)).toBe(false)
        clock.now = OUTAGE_WINDOW_MS - 1
        expect(tracker.record(502)).toBe(true)
    })

    it('keeps reporting the outage for further failures in the same window', () => {
        const clock = { now: 0 }
        const tracker = trackerAt(clock)

        expect(tracker.record(502)).toBe(false)
        clock.now += 100
        expect(tracker.record(503)).toBe(true)
        clock.now += 100
        expect(tracker.record(504)).toBe(true)
    })

    it('resets after a successful read', () => {
        const clock = { now: 0 }
        const tracker = trackerAt(clock)

        expect(tracker.record(502)).toBe(false)
        tracker.reset()
        clock.now += 100
        expect(tracker.record(504)).toBe(false)
    })

    it('pins the documented window and threshold', () => {
        expect(OUTAGE_WINDOW_MS).toBe(20_000)
        expect(OUTAGE_FAILURE_THRESHOLD).toBe(2)
    })
})

describe('gatewayStatusOf', () => {
    it('reads a top-level numeric or string status', () => {
        expect(gatewayStatusOf({ status: 502 })).toBe(502)
        expect(gatewayStatusOf({ status: '504' })).toBe(504)
    })

    it('reads the nested data status and rejects everything else', () => {
        expect(gatewayStatusOf({ data: { status: 503 } })).toBe(503)
        expect(gatewayStatusOf({ data: { status: '401' } })).toBeUndefined()
        expect(gatewayStatusOf({ status: 500 })).toBeUndefined()
        expect(gatewayStatusOf('502')).toBeUndefined()
        expect(gatewayStatusOf(null)).toBeUndefined()
    })
})
