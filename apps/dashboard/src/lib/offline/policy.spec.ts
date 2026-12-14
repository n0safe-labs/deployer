import { readFileSync } from 'node:fs'

import { afterEach, describe, expect, it, vi } from 'vitest'

import {
    assertOnline,
    isOffline,
    isOfflineReadablePath,
    isOfflineRefusal,
    offlineRefusalFromError,
    OFFLINE_READ_ONLY_CODE,
    OFFLINE_READ_ONLY_MESSAGE,
    OFFLINE_READ_ONLY_ROUTES,
    OfflineError,
    offlineWriteRefusal,
} from './policy'

afterEach(() => {
    vi.unstubAllGlobals()
})

describe('the offline gate', () => {
    it('is offline only when the browser says so', () => {
        expect(isOffline(false)).toBe(true)
        expect(isOffline(true)).toBe(false)
        expect(isOffline(null)).toBe(false)
    })

    it('throws the typed refusal, not a generic error', () => {
        vi.stubGlobal('navigator', { onLine: false })
        try {
            assertOnline()
            expect.unreachable('the assertion should have thrown')
        } catch (error) {
            expect(error).toBeInstanceOf(OfflineError)
            expect((error as OfflineError).code).toBe(OFFLINE_READ_ONLY_CODE)
            expect((error as OfflineError).message).toBe(
                OFFLINE_READ_ONLY_MESSAGE
            )
        }
    })

    it('does nothing online', () => {
        vi.stubGlobal('navigator', { onLine: true })
        expect(() => {
            assertOnline()
        }).not.toThrow()
    })

    it('describes the same refusal the worker returns', () => {
        const refusal = offlineWriteRefusal()
        expect(refusal.code).toBe(OFFLINE_READ_ONLY_CODE)
        expect(refusal.message).toBe(OFFLINE_READ_ONLY_MESSAGE)
        expect(isOfflineRefusal(refusal)).toBe(true)
        expect(isOfflineRefusal({ code: 'other', message: 'no' })).toBe(false)
        expect(isOfflineRefusal(null)).toBe(false)
    })

    it('recognises the typed refusal on a thrown mutation error', () => {
        expect(offlineRefusalFromError({ code: 'OFFLINE_READ_ONLY' })).toBe(
            true
        )
        expect(
            offlineRefusalFromError({
                data: { reason: 'offline_read_only' },
            })
        ).toBe(true)
        expect(
            offlineRefusalFromError(new Error(OFFLINE_READ_ONLY_MESSAGE))
        ).toBe(true)
        expect(
            offlineRefusalFromError({ code: 'CONFLICT', message: 'Stale' })
        ).toBe(false)
        expect(offlineRefusalFromError(null)).toBe(false)
        expect(offlineRefusalFromError('offline_read_only')).toBe(false)
    })
})

describe('the read-only route allowlist', () => {
    it('matches exact routes and their children only', () => {
        expect(isOfflineReadablePath('/')).toBe(true)
        expect(isOfflineReadablePath('/approvals')).toBe(true)
        expect(isOfflineReadablePath('/approvals?release=abc')).toBe(true)
        expect(isOfflineReadablePath('/releases/rel-1')).toBe(true)
        expect(isOfflineReadablePath('/inbox/incidents/inc-1')).toBe(true)
        expect(isOfflineReadablePath('/settings/access')).toBe(false)
        expect(isOfflineReadablePath('/releasesx')).toBe(false)
    })

    it('is the same list the service worker uses', () => {
        const source = readFileSync(
            new URL('../../../public/sw.js', import.meta.url),
            'utf8'
        )
        const block =
            /\/\/ BEGIN:READ_ONLY_ROUTES([\s\S]*?)\/\/ END:READ_ONLY_ROUTES/.exec(
                source
            )
        expect(block).not.toBeNull()
        const workerRoutes = Array.from(
            block?.[1]?.matchAll(/'([^']+)'/g) ?? [],
            (match) => match[1]
        )
        expect(workerRoutes).toEqual([...OFFLINE_READ_ONLY_ROUTES])
    })
})
