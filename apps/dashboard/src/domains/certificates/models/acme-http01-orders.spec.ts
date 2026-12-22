import { describe, expect, it } from 'vitest'

import type {
    AcmeHttp01AttemptView,
    AcmeHttp01OrderView,
} from '@deployer/bff-contracts/modules/acme-http01/schemas'

import { copy } from '../copy'
import {
    acmeHttp01AttemptRow,
    acmeHttp01AttemptRows,
    acmeHttp01BackoffView,
    acmeHttp01CancelFormErrors,
    acmeHttp01CancelRequest,
    acmeHttp01ChallengeView,
    acmeHttp01IdempotencyKey,
    acmeHttp01OrderRow,
    acmeHttp01OrderTiming,
    acmeHttp01StartFormErrors,
    acmeHttp01StartPayload,
    emptyAcmeHttp01CancelForm,
    emptyAcmeHttp01StartForm,
    formatAcmeHttp01Duration,
    parseAcmeHttp01Domains,
} from './acme-http01-orders'

const NOW = Date.parse('2027-01-15T10:00:00.000Z')
const KEY = 'dashboard-acme-http01:test'
const FUTURE = new Date(NOW + 3 * 3_600_000).toISOString()
const PAST = new Date(NOW - 1_000).toISOString()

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
        expiresAt: FUTURE,
        refusalCode: null,
        refusalDependency: null,
        refusalDetail: null,
        error: null,
        certificateSubject: 'CN=status.example.com',
        certificateIssuer: 'CN=Test CA',
        certificateSerial: '01',
        certificateFingerprintSha256: 'abcdef0123456789'.repeat(4),
        certificateNotBefore: '2026-12-16T14:25:52.000Z',
        certificateNotAfter: new Date(NOW + 30 * 86_400_000).toISOString(),
        certificateSans: ['status.example.com'],
        certificatePem:
            '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n',
        certificateIssuedAt: new Date(NOW - 1_000).toISOString(),
        runMetadata: {},
        startedAt: new Date(NOW - 10_000).toISOString(),
        completedAt: new Date(NOW - 1_000).toISOString(),
        createdAt: new Date(NOW - 10_000).toISOString(),
        updatedAt: new Date(NOW - 1_000).toISOString(),
        ...overrides,
    }
}

function attempt(
    overrides: Partial<AcmeHttp01AttemptView> = {}
): AcmeHttp01AttemptView {
    return {
        id: '33333333-3333-4333-8333-333333333333',
        orderId: order().id,
        attemptNumber: 3,
        kind: 'refusal',
        step: 'authorization',
        orderStatus: 'refused',
        refusalCode: null,
        refusalDependency: null,
        refusalDetail: null,
        error: null,
        metadata: {},
        actorId: 'user-1',
        occurredAt: new Date(NOW).toISOString(),
        ...overrides,
    }
}

describe('ACME HTTP-01 start and cancel form helpers', () => {
    it('validates required fields, domains, owner details, email and directory URL', () => {
        expect(
            acmeHttp01StartFormErrors(emptyAcmeHttp01StartForm())
        ).toMatchObject({
            idempotencyKey: copy.acmeHttp01.validation.idempotencyRequired,
            domains: copy.acmeHttp01.validation.domainsRequired,
        })
        const base = {
            ...emptyAcmeHttp01StartForm(KEY),
            domains: 'status.example.com',
        }
        expect(
            acmeHttp01StartFormErrors({
                ...base,
                idempotencyKey: 'x'.repeat(201),
                domains: '*.example.com',
                hostname: '*.example.com',
                ownerKind: 'not-a-kind',
                ownerId: 'x'.repeat(201),
                contactEmail: 'not-an-email',
                directoryUrl: 'http://ca.example.com/directory',
            })
        ).toMatchObject({
            idempotencyKey: copy.acmeHttp01.validation.idempotencyTooLong,
            domains:
                copy.acmeHttp01.validation.wildcardUnsupported('*.example.com'),
            hostname: copy.acmeHttp01.validation.hostnameWildcard,
            ownerKind: copy.acmeHttp01.validation.ownerKindInvalid,
            ownerId: copy.acmeHttp01.validation.ownerIdTooLong,
            contactEmail: copy.acmeHttp01.validation.emailInvalid,
            directoryUrl: copy.acmeHttp01.validation.directoryUrlInvalid,
        })
        expect(
            acmeHttp01StartFormErrors({
                ...base,
                domains: 'https://bad.example.com',
                hostname: 'bad/name',
            })
        ).toMatchObject({
            domains: copy.acmeHttp01.validation.domainInvalid(
                'https://bad.example.com'
            ),
            hostname: copy.acmeHttp01.validation.hostnameInvalid,
        })
        expect(
            acmeHttp01StartFormErrors({
                ...base,
                domains: Array.from(
                    { length: 101 },
                    (_, index) => `host${String(index)}.example.com`
                ).join('\n'),
            })
        ).toMatchObject({
            domains: copy.acmeHttp01.validation.domainsTooMany,
        })
        expect(
            acmeHttp01StartFormErrors({
                ...base,
                domains:
                    'Status.Example.com,\nstatus.example.com\nWWW.example.com',
                hostname: ' Status.Example.COM. ',
                ownerKind: 'custom_certificate',
                ownerId: ' cert-1 ',
                contactEmail: ' ops@example.com ',
                directoryUrl: ' https://acme.example.com/directory ',
            })
        ).toEqual({})
    })

    it('builds the exact start payload with normalized unique domains and optional fields omitted', () => {
        const values = {
            ...emptyAcmeHttp01StartForm(` ${KEY} `),
            domains:
                ' Status.Example.COM.,\nstatus.example.com www.example.com ',
            hostname: ' Status.Example.COM. ',
            ownerKind: 'status_page_custom_domain',
            ownerId: ' domain-1 ',
            contactEmail: ' ops@example.com ',
            directoryUrl: ' https://acme.example.com/directory ',
        }
        expect(parseAcmeHttp01Domains(values.domains)).toEqual([
            'status.example.com',
            'www.example.com',
        ])
        expect(acmeHttp01StartPayload(values)).toEqual({
            idempotencyKey: KEY,
            domains: ['status.example.com', 'www.example.com'],
            hostname: 'status.example.com',
            ownerKind: 'status_page_custom_domain',
            ownerId: 'domain-1',
            contactEmail: 'ops@example.com',
            directoryUrl: 'https://acme.example.com/directory',
        })
        expect(
            acmeHttp01StartPayload({
                ...emptyAcmeHttp01StartForm(KEY),
                domains: 'example.com',
            })
        ).toEqual({
            idempotencyKey: KEY,
            domains: ['example.com'],
        })
    })

    it('validates the optional cancel reason and trims the request body', () => {
        expect(acmeHttp01CancelFormErrors(emptyAcmeHttp01CancelForm())).toEqual(
            {}
        )
        expect(acmeHttp01CancelFormErrors({ reason: 'x'.repeat(501) })).toEqual(
            { reason: copy.acmeHttp01.validation.reasonTooLong }
        )
        expect(acmeHttp01CancelRequest('order-1', { reason: '   ' })).toEqual({
            params: { id: 'order-1' },
            body: {},
        })
        expect(
            acmeHttp01CancelRequest('order-1', { reason: ' rotating ' })
        ).toEqual({
            params: { id: 'order-1' },
            body: { reason: 'rotating' },
        })
    })

    it('generates a bounded idempotency key', () => {
        const key = acmeHttp01IdempotencyKey()
        expect(key.startsWith('dashboard-acme-http01:')).toBe(true)
        expect(key.length).toBeLessThanOrEqual(200)
    })
})

describe('ACME HTTP-01 expiry, backoff and challenge view', () => {
    it('formats durations and maps waiting, ready, none and unreadable backoff', () => {
        expect(formatAcmeHttp01Duration(59_000)).toBe('59s')
        expect(formatAcmeHttp01Duration(3_600_000)).toBe('1h')
        expect(formatAcmeHttp01Duration(5_400_000)).toBe('1h 30m')
        expect(formatAcmeHttp01Duration(86_400_000)).toBe('1d')
        expect(formatAcmeHttp01Duration(90_000_000)).toBe('1d 1h')

        const waiting = acmeHttp01BackoffView(
            order({
                backoffUntil: new Date(NOW + 3_600_000).toISOString(),
                retryAfter: new Date(NOW + 3_600_000).toISOString(),
                runMetadata: {
                    retries: 1,
                    rateLimitRetries: 2,
                    nextPollAt: new Date(NOW + 30_000).toISOString(),
                    lastPolledAt: PAST,
                },
            }),
            NOW
        )
        expect(waiting).toMatchObject({
            state: 'waiting',
            tone: 'motion',
            word: copy.acmeHttp01.backoff.waitingWord,
            detail: copy.acmeHttp01.backoff.waitingDetail('1h'),
            remainingMs: 3_600_000,
            retries: 1,
            rateLimitRetries: 2,
        })
        expect(
            acmeHttp01BackoffView(
                order({
                    backoffUntil: PAST,
                }),
                NOW
            )
        ).toMatchObject({
            state: 'ready',
            tone: 'live',
            word: copy.acmeHttp01.backoff.readyWord,
            remainingMs: 0,
        })
        const none = acmeHttp01BackoffView(
            order({
                runMetadata: {
                    nextPollAt: new Date(NOW + 30_000).toISOString(),
                },
            }),
            NOW
        )
        expect(none).toMatchObject({
            state: 'none',
            tone: 'idle',
            word: copy.acmeHttp01.backoff.noneWord,
            until: null,
        })
        expect(none.nextPollAt).toBe(new Date(NOW + 30_000).toISOString())
        expect(
            acmeHttp01BackoffView(order({ backoffUntil: 'not-a-date' }), NOW)
        ).toMatchObject({
            state: 'unreadable',
            tone: 'idle',
            word: copy.acmeHttp01.backoff.unreadableWord,
        })
    })

    it('combines order expiry, checkpoint word and backoff timing', () => {
        const timing = acmeHttp01OrderTiming(
            order({
                status: 'processing',
                checkpoint: 'challenge_responded',
                expiresAt: FUTURE,
                backoffUntil: new Date(NOW + 30 * 60_000).toISOString(),
                runMetadata: { retries: 1, rateLimitRetries: 2 },
            }),
            NOW
        )
        expect(timing).toMatchObject({
            checkpoint: 'challenge_responded',
            checkpointWord: copy.acmeHttp01.checkpoints.challenge_responded,
            active: true,
            attemptCount: 6,
            retries: 1,
            rateLimitRetries: 2,
        })
        expect(timing.expiry).toMatchObject({
            expired: false,
            tone: 'motion',
            word: '3h left',
        })
        expect(timing.backoff).toMatchObject({
            state: 'waiting',
            remainingMs: 30 * 60_000,
        })
    })

    it('projects the active challenge state, public token, path and expiry', () => {
        const pending = acmeHttp01ChallengeView(
            order({
                status: 'pending',
                checkpoint: 'authorization_fetched',
                expiresAt: FUTURE,
                runMetadata: {},
            }),
            NOW
        )
        expect(pending).toMatchObject({
            state: 'pending',
            tone: 'idle',
            word: copy.acmeHttp01.challenge.states.pending,
            token: null,
            path: null,
            expiry: {
                source: 'order',
                sourceLabel: copy.acmeHttp01.challenge.expirySourceOrder,
                expired: false,
                tone: 'motion',
                word: copy.acmeHttp01.challenge.expiryWord('3h'),
            },
        })

        const expiresAt = new Date(NOW + 30 * 60_000).toISOString()
        const ready = acmeHttp01ChallengeView(
            order({
                status: 'processing',
                checkpoint: 'challenge_ready',
                expiresAt: FUTURE,
                runMetadata: {
                    challengeToken: 'tok_123-abc',
                    challengeExpiresAt: expiresAt,
                    challengeReadyAt: new Date(NOW - 5_000).toISOString(),
                },
            }),
            NOW
        )
        expect(ready).toMatchObject({
            state: 'ready',
            tone: 'motion',
            word: copy.acmeHttp01.challenge.states.ready,
            token: 'tok_123-abc',
            path: '/.well-known/acme-challenge/tok_123-abc',
            readyAt: new Date(NOW - 5_000).toISOString(),
            expiry: {
                expiresAt,
                source: 'challenge',
                sourceLabel: copy.acmeHttp01.challenge.expirySourceChallenge,
                expired: false,
                word: copy.acmeHttp01.challenge.expiryWord('30m'),
            },
        })
        expect(
            acmeHttp01ChallengeView(
                order({
                    status: 'processing',
                    checkpoint: 'challenge_responded',
                    runMetadata: { challengeRespondedAt: PAST },
                }),
                NOW
            )
        ).toMatchObject({
            state: 'responded',
            tone: 'motion',
            word: copy.acmeHttp01.challenge.states.responded,
            respondedAt: PAST,
        })
        expect(
            acmeHttp01ChallengeView(
                order({
                    status: 'processing',
                    checkpoint: 'authorized',
                }),
                NOW
            )
        ).toMatchObject({
            state: 'validated',
            tone: 'live',
            word: copy.acmeHttp01.challenge.states.validated,
            path: null,
        })
        expect(acmeHttp01ChallengeView(order(), NOW)).toMatchObject({
            state: 'consumed',
            tone: 'live',
            word: copy.acmeHttp01.challenge.states.consumed,
            detail: copy.acmeHttp01.challenge.details.consumed,
        })
        const revoked = acmeHttp01ChallengeView(
            order({
                status: 'refused',
                refusalCode: 'wildcard_requires_dns01',
                refusalDependency: 'DNS-01',
            }),
            NOW
        )
        expect(revoked).toMatchObject({
            state: 'revoked',
            tone: 'fault',
            word: copy.acmeHttp01.challenge.states.revoked,
        })
        expect(revoked.detail).toContain('DNS-01')
        const expired = acmeHttp01ChallengeView(
            order({
                status: 'processing',
                checkpoint: 'challenge_ready',
                expiresAt: PAST,
            }),
            NOW
        )
        expect(expired).toMatchObject({
            state: 'expired',
            tone: 'fault',
            word: copy.acmeHttp01.challenge.states.expired,
            expiry: {
                expired: true,
                word: copy.acmeHttp01.challenge.expiredWord,
            },
        })
    })

    it('redacts secret-looking challenge token metadata and never exposes private keys', () => {
        const secret =
            '-----BEGIN EC PRIVATE KEY-----\nMHcCAQEE\n-----END EC PRIVATE KEY-----'
        const view = acmeHttp01ChallengeView(
            order({
                status: 'processing',
                checkpoint: 'challenge_ready',
                runMetadata: { challengeToken: secret },
            }),
            NOW
        )
        expect(view.token).toBe('[redacted private key]')
        expect(view.path).toBeNull()
        expect(JSON.stringify(view)).not.toContain('PRIVATE KEY')
        expect(JSON.stringify(view)).not.toContain('MHcCAQEE')
    })
})

describe('ACME HTTP-01 refusal and attempt projection', () => {
    it('projects refusal attempts with code, dependency and manual path guidance', () => {
        const wildcard = acmeHttp01AttemptRow(
            attempt({
                refusalCode: 'wildcard_requires_dns01',
                refusalDependency: 'DNS-01',
                refusalDetail: 'Wildcard requires DNS-01',
                metadata: { secret: 'metadata-secret' },
            })
        )
        expect(wildcard).toMatchObject({
            kindWord: copy.acmeHttp01.catalog.kind.refusal,
            kindTone: 'fault',
            orderStatusWord: 'Refused',
            orderStatusTone: 'fault',
            refusalCode: 'wildcard_requires_dns01',
            refusalDependency: 'DNS-01',
            refusalDetail: 'Wildcard requires DNS-01',
        })
        expect(wildcard.refusal).toMatchObject({
            code: 'wildcard_requires_dns01',
            tone: 'fault',
            word: 'DNS-01 required',
            dependency: 'DNS-01',
        })
        expect(wildcard.manualPath).toContain('DNS-01')
        expect(wildcard.refusal?.hint).toContain('DNS-01')

        const rate = acmeHttp01AttemptRow(
            attempt({
                kind: 'rate_limited',
                orderStatus: 'processing',
                refusalCode: 'acme_rate_limited',
                refusalDependency: 'ACME CA',
                refusalDetail: 'rate limit exceeded',
            })
        )
        expect(rate.refusal).toMatchObject({
            word: 'CA rate limit',
            dependency: 'ACME CA',
        })
        expect(rate.refusal?.hint).toContain('Retry-After')
        expect(rate.manualPath).toBeNull()
        expect(
            acmeHttp01AttemptRow(
                attempt({
                    kind: 'poll',
                    orderStatus: 'processing',
                    refusalCode: null,
                    refusalDetail: null,
                    error: null,
                })
            ).refusal
        ).toBeNull()
        expect(
            JSON.stringify(
                acmeHttp01AttemptRows([
                    attempt({
                        metadata: { privateKey: 'metadata-secret' },
                    }),
                ])
            )
        ).not.toContain('metadata-secret')
    })

    it('builds list rows with checkpoint, owner, challenge and timing views', () => {
        const row = acmeHttp01OrderRow(order(), NOW)
        expect(row).toMatchObject({
            hostname: 'status.example.com',
            statusWord: 'Issued',
            statusTone: 'live',
            checkpointWord: copy.acmeHttp01.checkpoints.completed,
            ownerLabel: 'Status page custom domain · domain-1',
            canResume: false,
            canRetry: false,
        })
        expect(row.challenge.state).toBe('consumed')
        expect(row.timing.expiry.expired).toBe(false)
        expect(
            acmeHttp01OrderRow(order({ ownerKind: null, ownerId: null }), NOW)
                .ownerLabel
        ).toBe(copy.acmeHttp01.ownerNotSet)
        expect(JSON.stringify(row)).not.toContain('BEGIN CERTIFICATE')
        expect(JSON.stringify(row)).not.toContain('PRIVATE KEY')
    })
})
