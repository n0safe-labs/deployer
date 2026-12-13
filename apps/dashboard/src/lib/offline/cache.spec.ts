import { describe, expect, it } from 'vitest'

import {
    CACHED_AT_HEADER,
    formatCachedAt,
    isOfflineServedMessage,
    OFFLINE_SERVED_MESSAGE,
    readCachedAt,
} from './cache'

function headers(value: string | null) {
    return { get: (name: string) => (name === CACHED_AT_HEADER ? value : null) }
}

describe('the cached-at stamp', () => {
    it('reads an ISO instant and normalises it', () => {
        expect(readCachedAt(headers('2026-12-13T03:04:05.000Z'))).toBe(
            '2026-12-13T03:04:05.000Z'
        )
    })

    it('treats a missing or unreadable stamp as absent, never as now', () => {
        expect(readCachedAt(headers(null))).toBeNull()
        expect(readCachedAt(headers(''))).toBeNull()
        expect(readCachedAt(headers('not a date'))).toBeNull()
    })

    it('formats in UTC and says "unknown" instead of inventing a time', () => {
        expect(formatCachedAt('2026-12-13T03:04:05.000Z')).toBe(
            '2026-12-13 03:04 UTC'
        )
        expect(formatCachedAt(null)).toBe('an unknown time')
        expect(formatCachedAt('not a date')).toBe('an unknown time')
    })
})

describe('the offline-served message', () => {
    it('accepts the worker contract and rejects lookalikes', () => {
        expect(
            isOfflineServedMessage({
                type: OFFLINE_SERVED_MESSAGE,
                url: '/releases',
                cachedAt: '2026-12-13T03:04:05.000Z',
            })
        ).toBe(true)
        expect(
            isOfflineServedMessage({
                type: OFFLINE_SERVED_MESSAGE,
                url: '/releases',
                cachedAt: 42,
            })
        ).toBe(false)
        expect(
            isOfflineServedMessage({
                type: 'something-else',
                url: '/releases',
                cachedAt: '2026-12-13T03:04:05.000Z',
            })
        ).toBe(false)
        expect(isOfflineServedMessage(null)).toBe(false)
    })
})
