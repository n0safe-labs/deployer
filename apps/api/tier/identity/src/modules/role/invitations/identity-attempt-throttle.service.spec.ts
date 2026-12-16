import { describe, expect, it } from 'vitest'

import {
    evaluateAttempt,
    throttleBucketId,
} from './identity-attempt-throttle.service'

describe('evaluateAttempt', () => {
    const now = new Date('2026-12-15T12:00:00Z')

    it('starts a fresh window when the previous one expired', () => {
        const decision = evaluateAttempt({
            now,
            expiresAt: new Date('2026-12-15T11:59:59Z'),
            count: 5,
            limit: 5,
            windowMs: 60_000,
        })
        expect(decision.result).toEqual({ allowed: true, remaining: 4 })
        expect(decision.nextCount).toBe(1)
        expect(decision.nextExpiresAt).toEqual(new Date('2026-12-15T12:01:00Z'))
    })

    it('allows attempts inside the window until the limit is reached', () => {
        const expiresAt = new Date('2026-12-15T12:05:00Z')
        const decision = evaluateAttempt({
            now,
            expiresAt,
            count: 1,
            limit: 5,
            windowMs: 300_000,
        })
        expect(decision.result).toEqual({ allowed: true, remaining: 3 })
        expect(decision.nextCount).toBe(2)
        expect(decision.nextExpiresAt).toEqual(expiresAt)
    })

    it('refuses once the limit is reached and reports retry seconds', () => {
        const decision = evaluateAttempt({
            now,
            expiresAt: new Date('2026-12-15T12:02:30Z'),
            count: 5,
            limit: 5,
            windowMs: 300_000,
        })
        expect(decision.result).toEqual({
            allowed: false,
            retryAfterSeconds: 150,
        })
        expect(decision.nextCount).toBe(5)
    })

    it('hashes bucket keys into deterministic ids', () => {
        expect(throttleBucketId('password-reset:email:a@b')).toMatch(
            /^auth-throttle:[0-9a-f]{64}$/
        )
        expect(throttleBucketId('x')).toBe(throttleBucketId('x'))
        expect(throttleBucketId('x')).not.toBe(throttleBucketId('y'))
    })
})
