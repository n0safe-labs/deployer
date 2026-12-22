import { describe, expect, it } from 'vitest'

import {
    SERVICE_ACCOUNT_SESSION_TTL_MS,
    SERVICE_ACCOUNT_TOKEN_PREFIX,
    evaluateServiceAccountTokenRecord,
    hashServiceAccountToken,
    isServiceAccountToken,
    mintServiceAccountToken,
    serviceAccountSessionShape,
    tokenPrefixOf,
    type ServiceAccountTokenRecord,
} from './service-account-token'

const now = new Date('2026-12-16T12:00:00Z')

function record(
    overrides: Partial<ServiceAccountTokenRecord> = {}
): ServiceAccountTokenRecord {
    return {
        tokenId: '11111111-1111-4111-8111-111111111111',
        accountId: '22222222-2222-4222-8222-222222222222',
        organizationId: 'org-1',
        role: 'viewer',
        status: 'active',
        expiresAt: new Date('2027-01-01T00:00:00Z'),
        revokedAt: null,
        accountExpiresAt: null,
        accountStatus: 'active',
        ...overrides,
    }
}

describe('service account token format', () => {
    it('mints a dsa_ token with 32 bytes of base64url entropy', () => {
        const token = mintServiceAccountToken()
        expect(token.startsWith(SERVICE_ACCOUNT_TOKEN_PREFIX)).toBe(true)
        expect(token).toHaveLength(4 + 43)
        expect(isServiceAccountToken(token)).toBe(true)
        expect(mintServiceAccountToken()).not.toBe(token)
    })

    it('rejects wrong prefixes, malformed payloads and non-strings', () => {
        expect(isServiceAccountToken('dk_abc')).toBe(false)
        expect(isServiceAccountToken('dsa_')).toBe(false)
        expect(isServiceAccountToken('dsa_short')).toBe(false)
        expect(isServiceAccountToken(`dsa_${'a'.repeat(42)}`)).toBe(false)
        expect(isServiceAccountToken(`dsa_${'a'.repeat(44)}`)).toBe(false)
        expect(isServiceAccountToken(`dsa_${'!'.repeat(43)}`)).toBe(false)
        expect(isServiceAccountToken(null)).toBe(false)
        expect(isServiceAccountToken(42)).toBe(false)
    })

    it('uses the first 12 characters as the display prefix and hashes with sha256 hex', () => {
        const token = mintServiceAccountToken()
        expect(tokenPrefixOf(token)).toBe(token.slice(0, 12))
        expect(tokenPrefixOf(token)).toHaveLength(12)
        const hash = hashServiceAccountToken(token)
        expect(hash).toMatch(/^[0-9a-f]{64}$/)
        expect(hash).not.toContain(token)
        expect(hash).not.toBe(hashServiceAccountToken(`${token}x`))
    })
})

describe('service account token evaluation', () => {
    it('accepts a valid active token and yields the token actor', () => {
        const evaluation = evaluateServiceAccountTokenRecord({
            record: record(),
            now,
        })
        expect(evaluation).toEqual({
            ok: true,
            actor: {
                id: '22222222-2222-4222-8222-222222222222',
                role: 'viewer',
                organizationId: 'org-1',
                tokenId: '11111111-1111-4111-8111-111111111111',
            },
        })
    })

    it('refuses a digest mismatch without leaking the record', () => {
        const evaluation = evaluateServiceAccountTokenRecord({
            tokenHashMatches: false,
            record: record(),
            now,
        })
        expect(evaluation).toMatchObject({
            ok: false,
            code: 'service_account_forbidden',
        })
    })

    it('refuses missing identity, tenant or role', () => {
        for (const overrides of [
            { tokenId: ' ' },
            { accountId: '' },
            { organizationId: '' },
            { role: '' },
        ] satisfies Partial<ServiceAccountTokenRecord>[]) {
            const evaluation = evaluateServiceAccountTokenRecord({
                record: record(overrides),
                now,
            })
            expect(evaluation).toMatchObject({
                ok: false,
                code: 'service_account_forbidden',
            })
        }
    })

    it('refuses a revoked token by timestamp or status', () => {
        const byTimestamp = evaluateServiceAccountTokenRecord({
            record: record({ revokedAt: new Date('2026-12-01T00:00:00Z') }),
            now,
        })
        expect(byTimestamp).toMatchObject({
            ok: false,
            code: 'service_account_revoked',
        })
        const byStatus = evaluateServiceAccountTokenRecord({
            record: record({ status: 'revoked' }),
            now,
        })
        expect(byStatus).toMatchObject({
            ok: false,
            code: 'service_account_revoked',
        })
    })

    it('refuses a revoked or inactive account', () => {
        expect(
            evaluateServiceAccountTokenRecord({
                record: record({ accountStatus: 'revoked' }),
                now,
            })
        ).toMatchObject({ ok: false, code: 'service_account_revoked' })
        expect(
            evaluateServiceAccountTokenRecord({
                record: record({ accountStatus: 'disabled' }),
                now,
            })
        ).toMatchObject({ ok: false, code: 'service_account_forbidden' })
    })

    it('refuses an expired token at the exact boundary', () => {
        const evaluation = evaluateServiceAccountTokenRecord({
            record: record({ expiresAt: new Date(now.getTime()) }),
            now,
        })
        expect(evaluation).toMatchObject({
            ok: false,
            code: 'service_account_expired',
        })
        expect(
            evaluateServiceAccountTokenRecord({
                record: record({
                    expiresAt: new Date(now.getTime() + 1),
                }),
                now,
            }).ok
        ).toBe(true)
    })

    it('refuses an expired account at the exact boundary', () => {
        const evaluation = evaluateServiceAccountTokenRecord({
            record: record({ accountExpiresAt: new Date(now.getTime()) }),
            now,
        })
        expect(evaluation).toMatchObject({
            ok: false,
            code: 'service_account_expired',
        })
        expect(
            evaluateServiceAccountTokenRecord({
                record: record({
                    accountExpiresAt: new Date(now.getTime() + 1),
                }),
                now,
            }).ok
        ).toBe(true)
    })

    it('accepts ISO date strings and rejects an unreadable expiry', () => {
        expect(
            evaluateServiceAccountTokenRecord({
                record: record({
                    expiresAt: '2027-01-01T00:00:00.000Z',
                    accountExpiresAt: '2027-02-01T00:00:00.000Z',
                }),
                now: now.toISOString(),
            }).ok
        ).toBe(true)
        expect(
            evaluateServiceAccountTokenRecord({
                record: record({ expiresAt: 'not-a-date' }),
                now,
            })
        ).toMatchObject({ ok: false, code: 'service_account_forbidden' })
    })
})

describe('service account synthetic session shape', () => {
    it('routes to the token tenant and names the token, with no secret material', () => {
        const rawToken = mintServiceAccountToken()
        const session = serviceAccountSessionShape(
            {
                id: '22222222-2222-4222-8222-222222222222',
                role: 'viewer',
                organizationId: 'org-1',
                tokenId: '11111111-1111-4111-8111-111111111111',
            },
            now
        )
        expect(session).toEqual({
            session: {
                id: 'sa-token:11111111-1111-4111-8111-111111111111',
                userId: '22222222-2222-4222-8222-222222222222',
                expiresAt: new Date(
                    now.getTime() + SERVICE_ACCOUNT_SESSION_TTL_MS
                ),
                activeOrganizationId: 'org-1',
            },
            user: {
                id: '22222222-2222-4222-8222-222222222222',
                name: 'Service account',
                role: 'viewer',
                kind: 'service_account',
                email: '',
                emailVerified: false,
                twoFactorEnabled: false,
            },
        })
        const serialized = JSON.stringify(session)
        expect(serialized).not.toContain(rawToken)
        expect(serialized).not.toContain(hashServiceAccountToken(rawToken))
        expect(serialized).not.toContain('tokenHash')
    })
})
