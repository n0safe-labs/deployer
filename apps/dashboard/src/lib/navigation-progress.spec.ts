import { describe, expect, it } from 'vitest'

import {
    IDLE_NAVIGATION_PROGRESS,
    PROGRESS_GIVE_UP_MS,
    PROGRESS_MIN_VISIBLE_MS,
    begin,
    expire,
    finish,
    getNavigationProgress,
} from './navigation-progress'

describe('navigation progress', () => {
    it('is idle until a navigation begins', () => {
        expect(IDLE_NAVIGATION_PROGRESS).toEqual({
            active: false,
            startedAt: null,
        })
        expect(getNavigationProgress()).toBe(IDLE_NAVIGATION_PROGRESS)
        expect(finish(IDLE_NAVIGATION_PROGRESS, 1_000)).toBe(
            IDLE_NAVIGATION_PROGRESS
        )
        expect(expire(IDLE_NAVIGATION_PROGRESS, 1_000)).toBe(
            IDLE_NAVIGATION_PROGRESS
        )
    })

    it('starts on begin and records when it started', () => {
        expect(begin(100)).toEqual({ active: true, startedAt: 100 })
    })

    it('hides at once when the navigation lands after the minimum', () => {
        const navigation = begin(100)

        expect(finish(navigation, 100 + PROGRESS_MIN_VISIBLE_MS)).toBe(
            IDLE_NAVIGATION_PROGRESS
        )
        expect(finish(navigation, 5_000)).toBe(IDLE_NAVIGATION_PROGRESS)
    })

    it('keeps the bar up until the minimum when the navigation lands early', () => {
        const navigation = begin(100)

        expect(finish(navigation, 100 + PROGRESS_MIN_VISIBLE_MS - 1)).toBe(
            navigation
        )
        expect(finish(navigation, 100 + PROGRESS_MIN_VISIBLE_MS)).toBe(
            IDLE_NAVIGATION_PROGRESS
        )
    })

    it('restarts while active and gives the new navigation its own window', () => {
        const first = begin(100)
        const second = begin(400)

        expect(second.active).toBe(true)
        expect(second.startedAt).toBe(400)
        expect(finish(first, 500)).toBe(IDLE_NAVIGATION_PROGRESS)
        expect(finish(second, 500)).toBe(second)
        expect(finish(second, 400 + PROGRESS_MIN_VISIBLE_MS)).toBe(
            IDLE_NAVIGATION_PROGRESS
        )
    })

    it('expires a navigation that never lands', () => {
        const navigation = begin(100)

        expect(expire(navigation, 100 + PROGRESS_GIVE_UP_MS - 1)).toBe(
            navigation
        )
        expect(expire(navigation, 100 + PROGRESS_GIVE_UP_MS)).toBe(
            IDLE_NAVIGATION_PROGRESS
        )
    })

    it('keeps the idle snapshot stable for the external store', () => {
        expect(getNavigationProgress()).toBe(getNavigationProgress())
        expect(IDLE_NAVIGATION_PROGRESS).toBe(IDLE_NAVIGATION_PROGRESS)
    })
})
