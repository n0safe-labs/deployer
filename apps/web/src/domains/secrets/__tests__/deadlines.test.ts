import { describe, expect, it } from 'vitest'

import {
    buildDeadlines,
    deadlineBucket,
    PROVIDER_RECHECK_MS,
    SOON_MS,
} from '../deadlines'

const HOUR = 3_600_000
/** A fixed clock: the register must never read the wall clock while building. */
const AT = Date.parse('2026-11-18T12:00:00Z')
const iso = (offset: number) => new Date(AT + offset).toISOString()

describe('buildDeadlines', () => {
    it('orders every source by the date it stops working, nearest first', () => {
        const rows = buildDeadlines({
            apiKeys: [
                {
                    id: 'k-1',
                    name: 'CI',
                    start: 'dk_abc12345',
                    expiresAt: iso(72 * HOUR),
                },
            ],
            invitations: [
                {
                    id: 'i-1',
                    email: 'grace@example.com',
                    status: 'pending',
                    expiresAt: iso(HOUR),
                },
            ],
            sessions: [
                {
                    id: 'session-12345678',
                    userAgent: 'Firefox on Linux',
                    expiresAt: iso(24 * HOUR),
                },
            ],
            providers: [
                {
                    id: 'p-1',
                    name: 'Cloudflare',
                    state: { checkedAt: iso(-23 * HOUR) },
                },
            ],
        })

        expect(rows.map((row) => row.kind)).toEqual([
            'invitation',
            'provider-check',
            'session',
            'api-key',
        ])
        expect(rows[0]?.at.getTime()).toBe(AT + HOUR)
    })

    it('drops what is not a deadline: no expiry, no longer pending, never checked', () => {
        const rows = buildDeadlines({
            apiKeys: [{ id: 'k-1', name: 'no expiry', expiresAt: null }],
            invitations: [
                {
                    id: 'i-1',
                    email: 'used@example.com',
                    status: 'used',
                    expiresAt: iso(HOUR),
                },
            ],
            providers: [
                { id: 'p-1', name: 'never checked', state: null },
                { id: 'p-2', name: 'no state', state: { checkedAt: null } },
            ],
        })

        expect(rows).toEqual([])
    })

    it('names the credential by its prefix, never by the value', () => {
        const [row] = buildDeadlines({
            apiKeys: [
                {
                    id: 'k-1',
                    name: 'CI',
                    start: 'dk_abc12345',
                    expiresAt: iso(HOUR),
                },
            ],
        })

        expect(row?.detail).toBe('dk_abc12345')
        expect(row?.subject).toBe('CI')
    })

    it('dates a provider check from the last one plus the re-check window', () => {
        const [row] = buildDeadlines({
            providers: [
                { id: 'p-1', name: 'Cloudflare', state: { checkedAt: iso(0) } },
            ],
        })

        expect(row?.at.getTime()).toBe(AT + PROVIDER_RECHECK_MS)
    })
})

describe('deadlineBucket', () => {
    const row = (offset: number) => ({
        id: 'r',
        kind: 'session' as const,
        subject: 'session',
        detail: null,
        at: new Date(AT + offset),
    })

    it('is already broken at or before the clock', () => {
        expect(deadlineBucket(row(-HOUR), AT)).toBe('past')
        expect(deadlineBucket(row(0), AT)).toBe('past')
    })

    it('splits this week from later at the window', () => {
        expect(deadlineBucket(row(SOON_MS - HOUR), AT)).toBe('soon')
        expect(deadlineBucket(row(SOON_MS + HOUR), AT)).toBe('later')
    })
})
