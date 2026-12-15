import { describe, expect, it } from 'vitest'

import type {
    NetworkCertificateReachabilityCheck,
    NetworkDnsProvider,
    NetworkIssueCertificateOutput,
    NetworkTlsCertificate,
    NetworkTlsCertificateAssignment,
    NetworkTlsSettings,
} from '@deployer/bff-contracts'

import { copy } from '../copy'
import {
    activeDnsProviders,
    assignFormErrors,
    assignPayload,
    assignmentRows,
    ATTEMPT_STATUS,
    certificateExpiryModel,
    checklistSummary,
    defaultDirectoryForCa,
    domainsSummary,
    emptyAssignForm,
    emptyIssueForm,
    emptyReachabilityForm,
    emptyRevokeForm,
    emptyUploadForm,
    formatCipherSuites,
    issueFormErrors,
    issuePayload,
    issueResultModel,
    isConflictError,
    MANAGED_STATUS,
    NO_DNS_PROVIDER,
    parseCipherSuites,
    reachabilityFormErrors,
    reachabilityPayload,
    revokeFormErrors,
    revokePayload,
    rotationInfo,
    settingsToForm,
    shortFingerprint,
    tlsSettingsFormErrors,
    tlsSettingsPayload,
    uploadFormErrors,
    uploadPayload,
} from './management'

const NOW = Date.parse('2026-01-01T00:00:00.000Z')

function certificate(
    overrides: Partial<NetworkTlsCertificate> = {}
): NetworkTlsCertificate {
    return {
        id: 'cert-1',
        host: 'api.example.test',
        domains: ['api.example.test', '*.example.test'],
        version: 1,
        source: 'uploaded',
        status: 'active',
        fingerprintSha256: 'abcdef0123456789',
        serialNumber: '01',
        issuer: 'Test CA',
        subject: 'CN=api.example.test',
        notBefore: '2025-12-01T00:00:00.000Z',
        notAfter: '2026-04-01T00:00:00.000Z',
        supersedesId: null,
        revokedAt: null,
        revokedReason: null,
        createdAt: '2025-12-01T00:00:00.000Z',
        ...overrides,
    }
}

function assignment(
    overrides: Partial<NetworkTlsCertificateAssignment> = {}
): NetworkTlsCertificateAssignment {
    return {
        id: 'asg-1',
        hostname: 'api.example.test',
        projectDomainId: null,
        certificateId: 'cert-1',
        version: 1,
        assignedBy: 'u1',
        assignedAt: '2025-12-02T00:00:00.000Z',
        ...overrides,
    }
}

function checklist(
    overrides: Partial<NetworkCertificateReachabilityCheck> = {}
): NetworkCertificateReachabilityCheck {
    return {
        host: 'example.test',
        wildcard: true,
        checkedAt: '2026-01-01T00:00:00.000Z',
        ready: true,
        checks: [
            {
                key: 'accountEmail',
                status: 'ok',
                detail: 'ops@example.test',
                dependency: null,
            },
            {
                key: 'traefik',
                status: 'ok',
                detail: 'writable',
                dependency: null,
            },
        ],
        ...overrides,
    }
}

function settings(): NetworkTlsSettings {
    return {
        policy: {
            minVersion: '1.2',
            cipherSuites: ['TLS_AES_256_GCM_SHA384'],
            hsts: {
                enabled: true,
                maxAgeSeconds: 31_536_000,
                includeSubdomains: true,
                preload: false,
            },
            httpsRedirect: true,
        },
        acme: {
            email: 'ops@example.test',
            ca: 'letsencrypt',
            caDirectoryUrl: 'https://acme-v02.api.letsencrypt.org/directory',
            challenge: 'http-01',
            dnsProviderId: null,
            autoRenewEnabled: true,
            renewBeforeDays: 30,
        },
        rowVersion: 4,
        updatedAt: '2026-01-01T00:00:00.000Z',
        updatedBy: 'u1',
        acmeAccountUrl: null,
    }
}

describe('status words', () => {
    it('maps managed certificate and attempt statuses to word plus tone', () => {
        expect(MANAGED_STATUS.active).toEqual({
            tone: 'live',
            word: copy.managed.status.active,
        })
        expect(MANAGED_STATUS.revoked.tone).toBe('fault')
        expect(ATTEMPT_STATUS.running.tone).toBe('motion')
        expect(ATTEMPT_STATUS.refused.tone).toBe('fault')
    })
})

describe('certificate display helpers', () => {
    it('maps expiry windows to status words and tones', () => {
        expect(
            certificateExpiryModel('2026-01-20T00:00:00.000Z', NOW)
        ).toMatchObject({ days: 19, tone: 'live' })
        expect(
            certificateExpiryModel('2026-01-10T00:00:00.000Z', NOW)
        ).toMatchObject({ days: 9, tone: 'motion' })
        expect(
            certificateExpiryModel('2026-01-01T12:00:00.000Z', NOW)
        ).toMatchObject({ days: 0, tone: 'motion' })
        expect(
            certificateExpiryModel('2025-12-30T00:00:00.000Z', NOW)
        ).toMatchObject({ days: -2, tone: 'fault' })
        expect(certificateExpiryModel('not-a-date', NOW)).toMatchObject({
            days: null,
            tone: 'idle',
        })
    })

    it('shortens fingerprints and joins domains without inventing values', () => {
        expect(shortFingerprint('AA:BB:CC:DD:EE:FF:00:11:22:33:44:55')).toBe(
            'aabbccddeeff'
        )
        expect(shortFingerprint('')).toBe(copy.common.placeholder)
        expect(domainsSummary(['a.test', 'b.test'])).toBe('a.test, b.test')
        expect(domainsSummary([])).toBe(copy.common.placeholder)
    })

    it('detects rotation from the managed versions for a host', () => {
        const certificates = [
            certificate({ id: 'c1', version: 1, status: 'superseded' }),
            certificate({ id: 'c2', version: 2, status: 'active' }),
            certificate({ id: 'c3', host: 'other.test', version: 4 }),
        ]
        expect(rotationInfo(' API.EXAMPLE.TEST. ', certificates)).toEqual({
            rotating: true,
            nextVersion: 3,
            existingCount: 2,
        })
        expect(rotationInfo('new.test', certificates)).toEqual({
            rotating: false,
            nextVersion: 1,
            existingCount: 0,
        })
    })

    it('joins assignments to managed certificates', () => {
        const rows = assignmentRows(
            [
                assignment(),
                assignment({
                    id: 'asg-2',
                    hostname: 'missing.test',
                    certificateId: 'missing',
                }),
            ],
            [certificate()]
        )
        expect(rows[0]).toMatchObject({
            hostname: 'api.example.test',
            certificateHost: 'api.example.test',
            certificateStatus: 'active',
        })
        expect(rows[1]).toMatchObject({
            certificateHost: null,
            certificateStatus: null,
        })
    })
})

describe('checklist and issuance models', () => {
    it('summarizes null, ready and not-ready checklists', () => {
        expect(checklistSummary(null)).toBeNull()
        expect(checklistSummary(checklist())).toMatchObject({
            tone: 'live',
            word: copy.checklist.ready,
            detail: copy.checklist.summary(true, 2, 2),
        })
        expect(
            checklistSummary(
                checklist({
                    ready: false,
                    checks: [
                        {
                            key: 'challenge',
                            status: 'ok',
                            detail: 'http-01',
                            dependency: null,
                        },
                        {
                            key: 'dnsProvider',
                            status: 'failed',
                            detail: 'missing account',
                            dependency: 'DNS provider',
                        },
                    ],
                })
            )
        ).toMatchObject({
            tone: 'fault',
            word: copy.checklist.notReady,
            detail: copy.checklist.summary(false, 1, 2),
        })
    })

    it('never claims issuance without a succeeded attempt and certificate', () => {
        const base: NetworkIssueCertificateOutput = {
            attempt: {
                id: 'a1',
                host: 'example.test',
                domains: ['example.test', '*.example.test'],
                trigger: 'manual',
                challenge: 'dns-01',
                ca: 'letsencrypt',
                status: 'succeeded',
                failureCode: null,
                detail: null,
                checklist: checklist(),
                certificateId: 'cert-1',
                startedAt: '2026-01-01T00:00:00.000Z',
                finishedAt: '2026-01-01T00:01:00.000Z',
            },
            certificate: certificate({ version: 2 }),
        }
        expect(issueResultModel(base)).toMatchObject({
            issued: true,
            tone: 'live',
        })
        expect(issueResultModel({ ...base, certificate: null })).toMatchObject({
            issued: false,
        })
        expect(
            issueResultModel({
                ...base,
                attempt: {
                    ...base.attempt,
                    status: 'refused',
                    failureCode: 'dns_provider_missing',
                    detail: 'DNS provider is missing',
                },
                certificate: null,
            })
        ).toMatchObject({
            issued: false,
            tone: 'fault',
            detail: 'DNS provider is missing',
        })
    })

    it('recognises conflict errors in the shapes oRPC returns', () => {
        expect(isConflictError({ code: 'CONFLICT' })).toBe(true)
        expect(isConflictError({ status: 409 })).toBe(true)
        expect(isConflictError({ data: { status: 409 } })).toBe(true)
        expect(isConflictError({ data: { code: 'CONFLICT' } })).toBe(true)
        expect(isConflictError(new Error('nope'))).toBe(false)
        expect(isConflictError(null)).toBe(false)
    })
})

describe('upload, assign and revoke form helpers', () => {
    it('validates the upload form and builds a normalized payload', () => {
        expect(uploadFormErrors(emptyUploadForm())).toMatchObject({
            host: copy.validation.hostRequired,
            certificateChainPem: copy.validation.chainRequired,
            privateKeyPem: copy.validation.keyRequired,
        })
        expect(
            uploadFormErrors({
                host: 'https://api.example.test',
                certificateChainPem: 'not pem',
                privateKeyPem: 'not key',
                assignHostname: 'bad/name',
            })
        ).toMatchObject({
            host: copy.validation.hostInvalid,
            certificateChainPem: copy.validation.chainInvalid,
            privateKeyPem: copy.validation.keyInvalid,
            assignHostname: copy.validation.assignHostnameInvalid,
        })

        const values = {
            host: ' API.Example.TEST. ',
            certificateChainPem: '-----BEGIN CERTIFICATE-----\nA\n',
            privateKeyPem: '-----BEGIN PRIVATE KEY-----\nB\n',
            assignHostname: ' WWW.Example.TEST. ',
        }
        expect(uploadFormErrors(values)).toEqual({})
        expect(uploadPayload(values)).toEqual({
            host: 'api.example.test',
            certificateChainPem: '-----BEGIN CERTIFICATE-----\nA',
            privateKeyPem: '-----BEGIN PRIVATE KEY-----\nB',
            assignHostname: 'www.example.test',
        })
    })

    it('validates assign and revoke forms', () => {
        expect(assignFormErrors(emptyAssignForm())).toMatchObject({
            certificateId: copy.validation.certificateRequired,
            hostname: copy.validation.hostRequired,
        })
        expect(assignFormErrors(emptyAssignForm('cert-1'))).toEqual({
            hostname: copy.validation.hostRequired,
        })
        expect(
            assignPayload({
                certificateId: ' cert-1 ',
                hostname: 'API.Example.TEST.',
            })
        ).toEqual({ certificateId: 'cert-1', hostname: 'api.example.test' })

        expect(revokeFormErrors(emptyRevokeForm())).toEqual({
            reason: copy.validation.reasonRequired,
        })
        expect(revokeFormErrors({ reason: 'x'.repeat(501) })).toEqual({
            reason: copy.validation.reasonTooLong,
        })
        expect(revokePayload('cert-1', { reason: ' rotated ' })).toEqual({
            certificateId: 'cert-1',
            reason: 'rotated',
        })
    })
})

describe('TLS settings form helpers', () => {
    it('round-trips settings through the form and payload', () => {
        const form = settingsToForm(settings())
        expect(form.acmeDnsProviderId).toBe(NO_DNS_PROVIDER)
        expect(form.tlsCipherSuites).toBe('TLS_AES_256_GCM_SHA384')
        expect(tlsSettingsFormErrors(form)).toEqual({})

        const payload = tlsSettingsPayload(form, 7)
        expect(payload.rowVersion).toBe(7)
        expect(payload).toEqual({
            policy: settings().policy,
            acme: settings().acme,
            rowVersion: 7,
        })
    })

    it('parses comma and newline separated cipher suites without duplicates', () => {
        expect(parseCipherSuites('TLS_A, TLS_B\nTLS_C, TLS_A\n')).toEqual([
            'TLS_A',
            'TLS_B',
            'TLS_C',
        ])
        expect(formatCipherSuites(['TLS_A', 'TLS_B'])).toBe('TLS_A\nTLS_B')
    })

    it('validates email, URL, DNS provider and numeric ranges', () => {
        const form = settingsToForm(settings())
        expect(
            tlsSettingsFormErrors({
                ...form,
                acmeEmail: '',
                acmeCaDirectoryUrl: 'http://insecure.test',
                acmeRenewBeforeDays: '0',
                hstsMaxAgeSeconds: '63072001',
            })
        ).toMatchObject({
            acmeEmail: copy.validation.emailRequired,
            acmeCaDirectoryUrl: copy.validation.caDirectoryUrlInvalid,
            acmeRenewBeforeDays: copy.validation.renewBeforeDaysInvalid,
            hstsMaxAgeSeconds: copy.validation.hstsMaxAgeInvalid,
        })
        expect(
            tlsSettingsFormErrors({
                ...form,
                acmeChallenge: 'dns-01',
                acmeDnsProviderId: NO_DNS_PROVIDER,
            })
        ).toMatchObject({
            acmeDnsProviderId: copy.validation.dnsProviderRequired,
        })
        expect(
            tlsSettingsFormErrors({
                ...form,
                acmeChallenge: 'dns-01',
                acmeCa: 'custom',
                acmeCaDirectoryUrl: 'https://ca.example.test/dir',
                acmeDnsProviderId: 'provider-1',
            })
        ).toEqual({})
    })

    it('provides directory defaults and active DNS provider choices', () => {
        expect(defaultDirectoryForCa('letsencrypt')).toContain('letsencrypt')
        expect(defaultDirectoryForCa('zerossl')).toContain('zerossl')
        expect(defaultDirectoryForCa('custom')).toBe('')
        const providers = [
            { id: 'a', isActive: true },
            { id: 'b', isActive: false },
        ] as NetworkDnsProvider[]
        expect(activeDnsProviders(providers).map((p) => p.id)).toEqual(['a'])
    })
})

describe('reachability and issuance form helpers', () => {
    it('validates and normalizes domain payloads', () => {
        expect(reachabilityFormErrors(emptyReachabilityForm())).toEqual({
            domain: copy.validation.domainRequired,
        })
        expect(issueFormErrors(emptyIssueForm())).toEqual({
            domain: copy.validation.domainRequired,
        })
        expect(
            reachabilityFormErrors({
                ...emptyReachabilityForm(),
                domain: 'https://example.test',
            })
        ).toEqual({
            domain: copy.validation.domainInvalid,
        })

        expect(
            reachabilityPayload({
                domain: ' Example.TEST. ',
                dnsProviderId: 'prov-1',
            })
        ).toEqual({ domain: 'example.test', dnsProviderId: 'prov-1' })
        expect(
            issuePayload({
                domain: 'Example.TEST',
                wildcard: false,
                dnsProviderId: NO_DNS_PROVIDER,
            })
        ).toEqual({ domain: 'example.test', wildcard: false })
    })
})
