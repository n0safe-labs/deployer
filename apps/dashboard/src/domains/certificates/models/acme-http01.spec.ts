import { describe, expect, it } from 'vitest'

import type { AcmeHttp01OrderView } from '@deployer/bff-contracts/modules/acme-http01/schemas'

import {
    ACME_HTTP01_STATUS,
    acmeHttp01AttemptSummary,
    acmeHttp01CertificateSummary,
    acmeHttp01Failure,
    acmeHttp01OrderCard,
    acmeHttp01OrderExpiry,
    acmeHttp01RunMetadata,
    safeAcmeHttp01Text,
} from './acme-http01'

const NOW = Date.parse('2027-01-15T10:00:00.000Z')

function order(
    overrides: Partial<AcmeHttp01OrderView> = {}
): AcmeHttp01OrderView {
    return {
        id: '22222222-2222-4222-8222-222222222222',
        ownerKind: 'status_page_custom_domain',
        ownerId: 'domain-1',
        idempotencyKey: 'status-page-domain:domain-1',
        hostname: 'status.example.com',
        domains: ['status.example.com'],
        accountId: '11111111-1111-4111-8111-111111111111',
        orderUrl: 'https://ca.test/order/1',
        authzUrl: 'https://ca.test/authz/1',
        challengeUrl: 'https://ca.test/challenge/1',
        finalizeUrl: 'https://ca.test/finalize/1',
        certificateUrl: 'https://ca.test/cert/1',
        status: 'valid',
        checkpoint: 'completed',
        attemptCount: 6,
        retryAfter: null,
        backoffUntil: null,
        expiresAt: new Date(NOW + 3_600_000).toISOString(),
        refusalCode: null,
        refusalDependency: null,
        refusalDetail: null,
        error: null,
        certificateSubject: 'CN=status.example.com',
        certificateIssuer: 'CN=Test CA',
        certificateSerial: '01',
        certificateFingerprintSha256: 'abcdef0123456789'.repeat(4),
        certificateNotBefore: '2026-12-16T14:25:52.000Z',
        certificateNotAfter: new Date(NOW + 10 * 86_400_000).toISOString(),
        certificateSans: ['status.example.com'],
        certificatePem:
            '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n',
        certificateIssuedAt: new Date(NOW - 1000).toISOString(),
        runMetadata: {
            retries: 1,
            rateLimitRetries: 2,
            lastPolledAt: new Date(NOW - 5000).toISOString(),
            nextPollAt: new Date(NOW + 5000).toISOString(),
        },
        startedAt: new Date(NOW - 10_000).toISOString(),
        completedAt: new Date(NOW - 1000).toISOString(),
        createdAt: new Date(NOW - 10_000).toISOString(),
        updatedAt: new Date(NOW - 1000).toISOString(),
        ...overrides,
    }
}

describe('ACME HTTP-01 dashboard status and refusal model', () => {
    it('maps every order status to a word and tone', () => {
        for (const status of [
            'pending',
            'ready',
            'processing',
            'valid',
            'invalid',
            'refused',
            'failed',
            'expired',
        ] as const) {
            expect(ACME_HTTP01_STATUS[status].word.length).toBeGreaterThan(0)
            expect(ACME_HTTP01_STATUS[status].tone).toBeTruthy()
        }
        expect(ACME_HTTP01_STATUS.valid).toEqual({
            tone: 'live',
            word: 'Issued',
        })
        expect(ACME_HTTP01_STATUS.refused.tone).toBe('fault')
    })

    it('returns no failure for a valid order even with an old error', () => {
        expect(
            acmeHttp01Failure(order({ status: 'valid', error: 'old refusal' }))
        ).toBeNull()
    })

    it('maps wildcard, challenge dependency, rate limit and certificate refusals to actionable guidance', () => {
        const wildcard = acmeHttp01Failure(
            order({
                status: 'refused',
                refusalCode: 'wildcard_requires_dns01',
                refusalDependency: 'DNS-01',
                refusalDetail: 'Wildcard requires DNS-01',
            })
        )
        expect(wildcard).toMatchObject({
            code: 'wildcard_requires_dns01',
            tone: 'fault',
            word: 'DNS-01 required',
            dependency: 'DNS-01',
        })
        expect(wildcard?.hint).toContain('DNS-01')
        expect(wildcard?.manualPath).toContain('DNS-01')

        const unavailable = acmeHttp01Failure(
            order({
                status: 'refused',
                refusalCode: 'challenge_service_unavailable',
                refusalDependency: 'HTTP-01 challenge handler',
                refusalDetail:
                    'HTTP-01 challenge service unavailable: no handler',
            })
        )
        expect(unavailable).toMatchObject({
            word: 'Challenge service unavailable',
            dependency: 'HTTP-01 challenge handler',
        })
        expect(unavailable?.hint).toContain('well-known/acme-challenge')
        expect(unavailable?.manualPath).not.toBeNull()

        const rate = acmeHttp01Failure(
            order({
                status: 'failed',
                refusalCode: 'acme_rate_limited',
                refusalDependency: 'ACME CA (https://ca.test/directory)',
                refusalDetail: 'rate limit exceeded',
            })
        )
        expect(rate?.word).toBe('CA rate limit')
        expect(rate?.hint).toContain('Retry-After')

        const badCert = acmeHttp01Failure(
            order({
                status: 'failed',
                refusalCode: 'certificate_hostname_mismatch',
                refusalDependency: 'ACME certificate validation',
                refusalDetail:
                    'Issued certificate does not cover requested hostname(s): other.example.com.',
            })
        )
        expect(badCert?.word).toBe('Certificate rejected')
        expect(badCert?.hint).toContain('not stored as valid')
    })

    it('redacts private key blocks from displayed text', () => {
        const secret =
            '-----BEGIN EC PRIVATE KEY-----\nMHcCAQEE\n-----END EC PRIVATE KEY-----'
        expect(safeAcmeHttp01Text(secret)).toBe('[redacted private key]')
        expect(safeAcmeHttp01Text(`failed: ${secret} token=abc`)).not.toContain(
            'PRIVATE KEY'
        )
    })
})

describe('ACME HTTP-01 expiry, certificate summary and renewal metadata', () => {
    it('models order expiry as live, expiring or expired from the injected clock', () => {
        const future = acmeHttp01OrderExpiry(
            order({ expiresAt: new Date(NOW + 3_600_000).toISOString() }),
            NOW
        )
        expect(future).toMatchObject({
            expired: false,
            tone: 'motion',
            word: '1h left',
        })
        const expired = acmeHttp01OrderExpiry(
            order({ expiresAt: new Date(NOW - 1).toISOString() }),
            NOW
        )
        expect(expired).toMatchObject({
            expired: true,
            tone: 'fault',
            word: 'Order expired',
        })
        const unknown = acmeHttp01OrderExpiry(order({ expiresAt: null }), NOW)
        expect(unknown).toMatchObject({
            expired: false,
            tone: 'idle',
            word: 'No expiry reported',
        })
    })

    it('summarizes public certificate metadata and never includes PEM or private key fields', () => {
        const summary = acmeHttp01CertificateSummary(order(), NOW)
        expect(summary).toMatchObject({
            present: true,
            subject: 'CN=status.example.com',
            issuer: 'CN=Test CA',
            serial: '01',
            shortFingerprint: 'abcdef012345',
            daysLeft: 10,
            renewalDue: true,
            expiryTone: 'motion',
            expiryWord: 'Renew in 10d',
            sans: ['status.example.com'],
        })
        const serialized = JSON.stringify(summary)
        expect(serialized).not.toContain('BEGIN CERTIFICATE')
        expect(serialized).not.toContain('PRIVATE KEY')
        expect(summary).not.toHaveProperty('certificatePem')
        expect(summary).not.toHaveProperty('certificatePrivateKeyPem')

        const expired = acmeHttp01CertificateSummary(
            order({
                certificateNotAfter: new Date(NOW - 86_400_000).toISOString(),
            }),
            NOW
        )
        expect(expired).toMatchObject({
            expiryTone: 'fault',
            expiryWord: 'Expired',
            renewalDue: true,
        })
        const notIssued = acmeHttp01CertificateSummary(
            order({
                status: 'failed',
                certificateFingerprintSha256: null,
                certificateNotAfter: null,
            }),
            NOW
        )
        expect(notIssued).toMatchObject({
            present: false,
            expiryTone: 'idle',
            expiryWord: 'Not issued',
        })
    })

    it('maps persisted backoff/retry metadata and action flags for cards', () => {
        const active = acmeHttp01OrderCard(
            order({
                status: 'processing',
                checkpoint: 'challenge_responded',
                retryAfter: new Date(NOW + 5000).toISOString(),
                backoffUntil: new Date(NOW + 5000).toISOString(),
                certificatePem: null,
            }),
            NOW
        )
        expect(active).toMatchObject({
            statusTone: 'motion',
            canResume: true,
            canCancel: true,
            canRetry: false,
            refusal: null,
        })
        expect(active.run).toMatchObject({
            attemptCount: 6,
            retries: 1,
            rateLimitRetries: 2,
            retryAfter: new Date(NOW + 5000).toISOString(),
            backoffUntil: new Date(NOW + 5000).toISOString(),
            checkpoint: 'challenge_responded',
        })
        const failed = acmeHttp01OrderCard(
            order({
                status: 'failed',
                refusalCode: 'authorization_timeout',
                refusalDependency: 'ACME CA (https://ca.test/directory)',
                refusalDetail: 'ACME authorization did not become valid',
            }),
            NOW
        )
        expect(failed).toMatchObject({
            canResume: false,
            canCancel: false,
            canRetry: true,
        })
        expect(failed.refusal?.word).toBe('Validation timed out')

        const valid = acmeHttp01OrderCard(order(), NOW)
        expect(valid).toMatchObject({
            canResume: false,
            canCancel: false,
            canRetry: false,
        })
        expect(JSON.stringify(valid)).not.toContain('PRIVATE KEY')
        expect(JSON.stringify(valid)).not.toContain('BEGIN CERTIFICATE')
    })

    it('summarizes persisted attempts without leaking metadata secrets', () => {
        const summary = acmeHttp01AttemptSummary([
            {
                id: 'a1',
                orderId: order().id,
                attemptNumber: 3,
                kind: 'refusal',
                step: 'authorization',
                orderStatus: 'failed',
                refusalCode: 'authorization_timeout',
                refusalDependency: 'ACME CA',
                refusalDetail: 'timed out',
                error: 'timed out',
                metadata: {},
                actorId: 'u1',
                occurredAt: new Date(NOW).toISOString(),
            },
            {
                id: 'a2',
                orderId: order().id,
                attemptNumber: 2,
                kind: 'rate_limited',
                step: 'authorization',
                orderStatus: 'processing',
                refusalCode: null,
                refusalDependency: null,
                refusalDetail: null,
                error: null,
                metadata: {},
                actorId: 'u1',
                occurredAt: new Date(NOW - 1000).toISOString(),
            },
        ])
        expect(summary).toEqual({
            total: 2,
            refusals: 1,
            rateLimited: 1,
            lastStep: 'authorization',
            lastAt: new Date(NOW).toISOString(),
        })
        expect(acmeHttp01RunMetadata(order()).checkpoint).toBe('completed')
    })
})
