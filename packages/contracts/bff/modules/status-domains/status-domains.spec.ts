import { describe, expect, it } from 'vitest'

import {
    STATUS_DOMAIN_CERTIFICATE_PEM_MAX,
    statusDomainAddInputSchema,
    statusDomainCertificateInstallInputSchema,
    statusDomainCertificateSchema,
    statusDomainHistoryQuerySchema,
    statusDomainSchema,
    statusDomainsContract,
} from './status-domains'

const ID = '11111111-1111-4111-8111-111111111111'
const ROOT = '22222222-2222-4222-8222-222222222222'
const NOW = '2026-12-16T12:00:00.000Z'

const certificate = {
    subject: 'CN=status.example.test',
    issuer: 'CN=Example CA',
    serial: 'ABC123',
    fingerprintSha256: 'a'.repeat(64),
    notBefore: '2026-01-01T00:00:00.000Z',
    notAfter: '2027-01-01T00:00:00.000Z',
    sans: ['status.example.test'],
}

const domain = {
    id: ID,
    hostname: 'status.example.test',
    challengeType: 'txt' as const,
    challengeName: '_deployer-verify.status.example.test',
    challengeToken: 'deployer-status-verify=abc',
    verificationStatus: 'verified' as const,
    lastVerifiedAt: NOW,
    verificationError: null,
    tlsStatus: 'issued' as const,
    certificate,
    renewalStatus: 'valid' as const,
    tlsLastError: null,
    tlsRequestedAt: NOW,
    tlsIssuedAt: NOW,
    tlsNextRenewalAt: '2026-12-02T00:00:00.000Z',
    isActive: true,
    rowVersion: 2,
    createdBy: 'user-1',
    updatedBy: 'user-1',
    createdAt: NOW,
    updatedAt: NOW,
}

describe('status domains contract schemas', () => {
    it('bounds the add input and defaults the challenge to txt', () => {
        const parsed = statusDomainAddInputSchema.parse({
            rootId: ROOT,
            hostname: '  status.example.test  ',
        })
        expect(parsed).toEqual({
            rootId: ROOT,
            hostname: 'status.example.test',
            challengeType: 'txt',
        })
        expect(
            statusDomainAddInputSchema.safeParse({
                rootId: ROOT,
                hostname: '',
            }).success
        ).toBe(false)
        expect(
            statusDomainAddInputSchema.safeParse({
                rootId: ROOT,
                hostname: 'a'.repeat(254),
            }).success
        ).toBe(false)
        expect(
            statusDomainAddInputSchema.safeParse({
                rootId: ROOT,
                hostname: 'status.example.test',
                challengeType: 'http-01',
            }).success
        ).toBe(false)
    })

    it('bounds verification history queries', () => {
        expect(
            statusDomainHistoryQuerySchema.parse({ rootId: ROOT })
        ).toMatchObject({ limit: 50 })
        expect(
            statusDomainHistoryQuerySchema.safeParse({
                rootId: ROOT,
                limit: 201,
            }).success
        ).toBe(false)
        expect(
            statusDomainHistoryQuerySchema.safeParse({
                rootId: ROOT,
                limit: 0,
            }).success
        ).toBe(false)
    })

    it('never exposes a private key or PEM field in the output view', () => {
        const keys = Object.keys(statusDomainSchema.shape)
        expect(keys).not.toContain('privateKey')
        expect(keys).not.toContain('certificatePem')
        expect(keys).not.toContain('pem')
        expect(Object.keys(statusDomainCertificateSchema.shape)).not.toContain(
            'privateKey'
        )
        expect(statusDomainSchema.parse(domain)).toMatchObject({
            hostname: 'status.example.test',
            tlsStatus: 'issued',
        })
        expect(
            statusDomainSchema.safeParse({ ...domain, tlsStatus: 'bogus' })
                .success
        ).toBe(false)
    })

    it('rejects private keys and oversized certificate PEM bodies in the install input', () => {
        const pem = `-----BEGIN CERTIFICATE-----\n${'A'.repeat(80)}\n-----END CERTIFICATE-----`
        expect(
            statusDomainCertificateInstallInputSchema.safeParse({
                rootId: ROOT,
                certificatePem: pem,
            }).success
        ).toBe(true)

        for (const label of [
            'PRIVATE KEY',
            'EC PRIVATE KEY',
            'RSA PRIVATE KEY',
            'ENCRYPTED PRIVATE KEY',
        ]) {
            expect(
                statusDomainCertificateInstallInputSchema.safeParse({
                    rootId: ROOT,
                    certificatePem: `-----BEGIN ${label}-----\nabc\n-----END ${label}-----`,
                }).success
            ).toBe(false)
        }

        expect(
            statusDomainCertificateInstallInputSchema.safeParse({
                rootId: ROOT,
                certificatePem: `-----BEGIN CERTIFICATE-----\n${'A'.repeat(STATUS_DOMAIN_CERTIFICATE_PEM_MAX + 1)}\n-----END CERTIFICATE-----`,
            }).success
        ).toBe(false)
    })

    it('declares the complete router surface', () => {
        expect(Object.keys(statusDomainsContract).sort()).toEqual([
            'add',
            'get',
            'history',
            'installCertificate',
            'list',
            'remove',
            'requestCertificate',
            'status',
            'verify',
        ])
    })
})
