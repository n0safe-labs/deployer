import { describe, expect, it } from 'vitest'

import type { StatusDomain } from '@deployer/bff-contracts/modules/status-domains/status-domains'

import { statusDomainsCopy } from './copy'
import {
    attemptOutcomeMark,
    certificatePemGuard,
    challengeSummary,
    renewalLabel,
    statusDomainErrorText,
    tlsMark,
    tlsSummary,
    verificationMark,
} from './model'

const NOW = new Date('2026-12-16T12:00:00.000Z')

function domain(overrides: Partial<StatusDomain> = {}): StatusDomain {
    return {
        id: '11111111-1111-4111-8111-111111111111',
        hostname: 'status.example.test',
        challengeType: 'txt',
        challengeName: '_deployer-verify.status.example.test',
        challengeToken: 'deployer-status-verify=abc123',
        verificationStatus: 'pending',
        lastVerifiedAt: null,
        verificationError: null,
        tlsStatus: 'not_requested',
        certificate: null,
        renewalStatus: 'not_applicable',
        tlsLastError: null,
        tlsRequestedAt: null,
        tlsIssuedAt: null,
        tlsNextRenewalAt: null,
        isActive: true,
        rowVersion: 1,
        createdBy: 'user-1',
        updatedBy: 'user-1',
        createdAt: NOW.toISOString(),
        updatedAt: NOW.toISOString(),
        ...overrides,
    }
}

describe('status domains dashboard model', () => {
    it('maps verification, TLS and attempt outcomes to honest marks', () => {
        expect(verificationMark('pending')).toEqual({
            tone: 'motion',
            word: statusDomainsCopy.verificationStatus.pending,
        })
        expect(verificationMark('verified').tone).toBe('live')
        expect(verificationMark('failed').tone).toBe('fault')

        expect(tlsMark('not_requested')).toEqual({
            tone: 'idle',
            word: statusDomainsCopy.tlsStatus.not_requested,
        })
        expect(tlsMark('requested').tone).toBe('motion')
        expect(tlsMark('pending').tone).toBe('motion')
        expect(tlsMark('issued').tone).toBe('live')
        expect(tlsMark('expiring').tone).toBe('motion')
        expect(tlsMark('expired').tone).toBe('fault')
        expect(tlsMark('failed').tone).toBe('fault')
        expect(attemptOutcomeMark('verified').tone).toBe('live')
        expect(attemptOutcomeMark('mismatch').tone).toBe('fault')
        expect(attemptOutcomeMark('record_missing').word).toBe(
            statusDomainsCopy.attemptOutcome.record_missing
        )
        expect(attemptOutcomeMark('dns_unavailable').word).toBe(
            statusDomainsCopy.attemptOutcome.dns_unavailable
        )
        expect(renewalLabel('expiring')).toBe(
            statusDomainsCopy.renewalStatus.expiring
        )
    })

    it('builds copy-ready challenge instructions for txt and cname', () => {
        const txt = challengeSummary(domain())
        expect(txt.typeLabel).toBe(statusDomainsCopy.challengeTypes.txt)
        expect(txt.name).toBe('_deployer-verify.status.example.test')
        expect(txt.value).toBe('deployer-status-verify=abc123')
        expect(txt.instruction).toContain(txt.name)
        expect(txt.instruction).toContain(txt.value)

        const cname = challengeSummary(
            domain({
                challengeType: 'cname',
                challengeToken: 'abc.status-verify.deployer.invalid',
            })
        )
        expect(cname.typeLabel).toBe(statusDomainsCopy.challengeTypes.cname)
        expect(cname.instruction).toContain(
            'abc.status-verify.deployer.invalid'
        )
    })

    it('summarizes TLS expiry/renewal/error from persisted metadata', () => {
        expect(tlsSummary(domain(), NOW)).toMatchObject({
            expiryText: statusDomainsCopy.expiryNever,
            renewalText: statusDomainsCopy.renewalStatus.not_applicable,
            notAfter: null,
            error: null,
        })
        const valid = tlsSummary(
            domain({
                tlsStatus: 'issued',
                renewalStatus: 'valid',
                certificate: {
                    subject: 'CN=status.example.test',
                    issuer: 'CN=Example CA',
                    serial: 'AB',
                    fingerprintSha256: 'a'.repeat(64),
                    notBefore: '2026-12-01T00:00:00.000Z',
                    notAfter: '2027-12-01T00:00:00.000Z',
                    sans: ['status.example.test'],
                },
            }),
            NOW
        )
        expect(valid.expiryText).toBe(statusDomainsCopy.expiryValid)
        expect(valid.mark.tone).toBe('live')

        const expiring = tlsSummary(
            domain({
                tlsStatus: 'expiring',
                renewalStatus: 'expiring',
                certificate: {
                    subject: 'CN=status.example.test',
                    issuer: 'CN=Example CA',
                    serial: 'AB',
                    fingerprintSha256: 'a'.repeat(64),
                    notBefore: '2026-12-01T00:00:00.000Z',
                    notAfter: '2027-01-05T00:00:00.000Z',
                    sans: ['status.example.test'],
                },
            }),
            NOW
        )
        expect(expiring.expiryText).toBe(statusDomainsCopy.expiryExpiring)
        expect(expiring.renewalText).toBe(
            statusDomainsCopy.renewalStatus.expiring
        )

        const failed = tlsSummary(
            domain({
                tlsStatus: 'failed',
                tlsLastError: 'acme_solver_unavailable',
            }),
            NOW
        )
        expect(failed.mark.tone).toBe('fault')
        expect(failed.error).toBe('acme_solver_unavailable')
    })

    it('guards manual certificate PEM input before submit', () => {
        expect(certificatePemGuard('   ')).toEqual({
            ok: false,
            reason: statusDomainsCopy.pemRequired,
        })
        expect(
            certificatePemGuard('-----BEGIN PRIVATE KEY-----\nabc\n')
        ).toEqual({
            ok: false,
            reason: statusDomainsCopy.privateKeyRejected,
        })
        expect(
            certificatePemGuard(
                '-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----'
            )
        ).toEqual({
            ok: true,
            value: '-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----',
        })
        expect(certificatePemGuard('A'.repeat(40_000)).ok).toBe(false)
    })

    it('extracts safe refusal text and redacts private key material', () => {
        expect(
            statusDomainErrorText({
                data: {
                    code: 'acme_solver_unavailable',
                    manualPath: 'Install manually',
                },
            })
        ).toContain('acme_solver_unavailable')
        expect(statusDomainErrorText(new Error('boom'))).toBe('boom')
        expect(
            statusDomainErrorText(
                new Error(
                    'bad -----BEGIN PRIVATE KEY----- body -----END PRIVATE KEY-----'
                )
            )
        ).not.toContain('BEGIN PRIVATE KEY')
        expect(statusDomainErrorText(null)).toBe(statusDomainsCopy.unknownError)
    })
})
