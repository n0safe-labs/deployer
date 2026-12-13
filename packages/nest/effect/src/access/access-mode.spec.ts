import { describe, expect, it } from 'vitest'

import type { Scope } from '@deployer/auth/authz'

import {
    accessModeFromEnv,
    forbiddenLogBody,
    wouldStatusOf,
} from './access-mode'

describe('accessModeFromEnv', () => {
    it('an explicit shadow or enforce wins, case-insensitively and trimmed', () => {
        expect(
            accessModeFromEnv({
                AUTHZ_MODE: ' Shadow ',
                NODE_ENV: 'production',
            })
        ).toEqual({ mode: 'shadow', reason: 'AUTHZ_MODE=shadow' })
        expect(
            accessModeFromEnv({
                AUTHZ_MODE: 'ENFORCE',
                NODE_ENV: 'development',
            })
        ).toEqual({ mode: 'enforce', reason: 'AUTHZ_MODE=enforce' })
    })

    it('production defaults to enforce, from either variable', () => {
        const fromNode = accessModeFromEnv({ NODE_ENV: 'production' })
        expect(fromNode.mode).toBe('enforce')
        expect(fromNode.reason).toContain('production default is enforce')

        const fromDeployer = accessModeFromEnv({ DEPLOYER_ENV: 'production' })
        expect(fromDeployer.mode).toBe('enforce')
    })

    it('a non-production process defaults to shadow', () => {
        const resolved = accessModeFromEnv({ NODE_ENV: 'development' })
        expect(resolved.mode).toBe('shadow')
        expect(resolved.reason).toContain('defaults to shadow')
        expect(accessModeFromEnv({}).mode).toBe('shadow')
    })

    it('off no longer disables the gate: it falls back to the default and says so', () => {
        const dev = accessModeFromEnv({
            AUTHZ_MODE: 'off',
            NODE_ENV: 'development',
        })
        expect(dev.mode).toBe('shadow')
        expect(dev.reason).toContain('no longer disables the gate')

        const prod = accessModeFromEnv({
            AUTHZ_MODE: 'off',
            NODE_ENV: 'production',
        })
        expect(prod.mode).toBe('enforce')
    })

    it('an unrecognised value falls back without echoing it', () => {
        const resolved = accessModeFromEnv({
            AUTHZ_MODE: 's3cr3t-value',
            NODE_ENV: 'development',
        })
        expect(resolved.mode).toBe('shadow')
        expect(resolved.reason).toContain('neither shadow nor enforce')
        // A mistyped variable may hold a secret; the reason names the shape, never the value.
        expect(resolved.reason).not.toContain('s3cr3t')
    })

    it('an empty value is treated as unset', () => {
        expect(
            accessModeFromEnv({ AUTHZ_MODE: '   ', NODE_ENV: 'production' })
                .mode
        ).toBe('enforce')
    })
})

describe('wouldStatusOf', () => {
    it('is 200 for an allow and 403 for a refusal', () => {
        expect(wouldStatusOf({ allowed: true })).toBe(200)
        expect(wouldStatusOf({ allowed: false })).toBe(403)
    })
})

describe('forbiddenLogBody', () => {
    const scope: Scope = {
        kind: 'service',
        id: '3f2a1b4c-1111-4222-8333-444444444444',
    }

    it('is the 403 payload the gate answers with', () => {
        expect(
            forbiddenLogBody(
                { permission: 'service:deploy', reason: 'no grant' },
                { kind: 'platform' }
            )
        ).toEqual({
            code: 'FORBIDDEN',
            status: 403,
            permission: 'service:deploy',
            scope: { kind: 'platform' },
            reason: 'no grant',
        })
    })

    it('redacts the reason and truncates a UUID scope id', () => {
        const body = forbiddenLogBody(
            {
                permission: 'service:deploy',
                reason: 'jane@example.com has no grant for Bearer abcdefghijklmnop',
            },
            scope
        )
        expect(body.scope).toEqual({ kind: 'service', id: '3f2a1b4c' })
        expect(body.reason).toContain('[email]')
        expect(body.reason).toContain('Bearer [redacted]')
        expect(body.reason).not.toContain('jane@example.com')
    })
})
