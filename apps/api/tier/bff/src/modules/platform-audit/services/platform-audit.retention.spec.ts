import { describe, expect, it } from 'vitest'

import {
    PLATFORM_AUDIT_RETENTION_ENV,
    resolvePlatformAuditRetention,
} from './platform-audit.retention'

const NOW = new Date('2026-12-09T12:00:00.000Z')

describe('the platform-audit retention resolution', () => {
    it('lets a stored row win over a stale environment value', () => {
        const resolved = resolvePlatformAuditRetention({
            policy: { enabled: true, retentionDays: 30, maxRows: null },
            env: { [PLATFORM_AUDIT_RETENTION_ENV]: '90' },
            now: NOW,
        })
        expect(resolved).toMatchObject({
            source: 'policy',
            enabled: true,
            usable: true,
            retentionDays: 30,
            configurationError: null,
        })
        expect(resolved.cutoff?.toISOString()).toBe('2026-11-09T12:00:00.000Z')
    })

    it('reports a disabled row without falling through to the environment', () => {
        const resolved = resolvePlatformAuditRetention({
            policy: { enabled: false, retentionDays: 30, maxRows: null },
            env: { [PLATFORM_AUDIT_RETENTION_ENV]: '90' },
            now: NOW,
        })
        expect(resolved).toMatchObject({
            source: 'disabled',
            enabled: false,
            usable: false,
            retentionDays: null,
            cutoff: null,
            configurationError: null,
        })
    })

    it('surfaces an out-of-bounds stored value instead of clamping it', () => {
        const tooSmall = resolvePlatformAuditRetention({
            policy: { enabled: true, retentionDays: 6, maxRows: null },
            env: {},
            now: NOW,
        })
        expect(tooSmall).toMatchObject({
            source: 'policy',
            usable: false,
            retentionDays: null,
            cutoff: null,
        })
        expect(tooSmall.configurationError).toContain('at least 7 days')
        expect(tooSmall.configurationError).toContain('retention_policies')

        const tooLarge = resolvePlatformAuditRetention({
            policy: { enabled: true, retentionDays: 3_651, maxRows: null },
            env: {},
            now: NOW,
        })
        expect(tooLarge.usable).toBe(false)
        expect(tooLarge.configurationError).toContain('at most 3650 days')
    })

    it('accepts both bounds of the stored window', () => {
        for (const days of [7, 3_650]) {
            const resolved = resolvePlatformAuditRetention({
                policy: { enabled: true, retentionDays: days, maxRows: null },
                env: {},
                now: NOW,
            })
            expect(resolved).toMatchObject({
                source: 'policy',
                usable: true,
                retentionDays: days,
            })
        }
    })

    it('falls back to the environment only when no row exists', () => {
        const resolved = resolvePlatformAuditRetention({
            policy: null,
            env: { [PLATFORM_AUDIT_RETENTION_ENV]: '45' },
            now: NOW,
        })
        expect(resolved).toMatchObject({
            source: 'environment',
            enabled: true,
            usable: true,
            retentionDays: 45,
            maxRows: null,
        })
    })

    it('is disabled when neither a row nor the variable exists', () => {
        expect(
            resolvePlatformAuditRetention({ policy: null, env: {}, now: NOW })
        ).toMatchObject({
            source: 'disabled',
            enabled: false,
            usable: false,
            configurationError: null,
        })
    })

    it('reports an invalid environment value as an environment error', () => {
        const resolved = resolvePlatformAuditRetention({
            policy: null,
            env: { [PLATFORM_AUDIT_RETENTION_ENV]: 'not-a-number' },
            now: NOW,
        })
        expect(resolved).toMatchObject({
            source: 'environment',
            enabled: true,
            usable: false,
        })
        expect(resolved.configurationError).toContain('whole number')
    })

    it('carries the stored row cap through even though platform audit ignores it', () => {
        const resolved = resolvePlatformAuditRetention({
            policy: { enabled: true, retentionDays: 30, maxRows: 50_000 },
            env: {},
            now: NOW,
        })
        expect(resolved.maxRows).toBe(50_000)
    })
})
