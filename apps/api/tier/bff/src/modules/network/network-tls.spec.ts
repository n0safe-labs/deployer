import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import {
    networkCertificateReachabilityCheckSchema,
    networkCheckCertificateReachabilityInputSchema,
    networkIssueCertificateInputSchema,
    networkTlsCertificateUploadInputSchema,
    networkTlsSettingsUpdateInputSchema,
} from '@deployer/bff-contracts'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { PlatformAuditRepository } from '../platform-audit/repositories/platform-audit.repository'
import { PlatformAuditService } from '../platform-audit/services/platform-audit.service'

import {
    toNetworkCertificateReachabilityCheck,
    toNetworkCertificateRenewalAttempt,
    toNetworkIssueCertificateOutput,
    toNetworkTlsCertificate,
    toNetworkTlsCertificateAssignment,
    toNetworkTlsCertificateAssignResult,
    toNetworkTlsCertificateRevokeResult,
    toNetworkTlsCertificateUploadResult,
    toNetworkTlsSettings,
    toNetworkTlsSettingsUpdateResult,
    type TlsCertificateRow,
} from './network-mappers'
import {
    recordTlsAudit,
    tlsAuditChangedKeys,
    tlsAuditResourceType,
    tlsAuditSummary,
} from './network-tls-audit'

const certificate = (
    overrides: Partial<TlsCertificateRow> = {}
): TlsCertificateRow => ({
    id: 'cert-1',
    host: 'app.example.com',
    domains: ['app.example.com'],
    version: 2,
    source: 'uploaded',
    status: 'active',
    fingerprintSha256: 'ab:cd',
    serialNumber: '1234',
    issuer: 'Test CA',
    subject: 'CN=app.example.com',
    notBefore: '2026-01-01T00:00:00.000Z',
    notAfter: '2026-04-01T00:00:00.000Z',
    supersedesId: 'cert-0',
    revokedAt: null,
    revokedReason: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
})

const assignment = {
    id: 'assign-1',
    hostname: 'app.example.com',
    projectDomainId: 'domain-1',
    certificateId: 'cert-1',
    version: 2,
    assignedBy: 'u1',
    assignedAt: '2026-01-01T00:05:00.000Z',
}

const applied = {
    written: true,
    certificateCount: 1,
    detail: null,
}

const settings = {
    policy: {
        minVersion: '1.2' as const,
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
        email: 'ops@sebille.net',
        ca: 'letsencrypt' as const,
        caDirectoryUrl: 'https://acme-v02.api.letsencrypt.org/directory',
        challenge: 'http-01' as const,
        dnsProviderId: null,
        autoRenewEnabled: true,
        renewBeforeDays: 30,
    },
    rowVersion: 3,
    updatedAt: '2026-01-01T00:00:00.000Z',
    updatedBy: 'u1',
    acmeAccountUrl: 'https://acme-v02.api.letsencrypt.org/acme/acct/1',
}

const check = {
    host: 'app.example.com',
    wildcard: false,
    checkedAt: '2026-01-01T00:00:00.000Z',
    ready: true,
    checks: [
        {
            key: 'accountEmail' as const,
            status: 'ok' as const,
            detail: 'ops@sebille.net',
            dependency: null,
        },
    ],
}

const attempt = {
    id: 'attempt-1',
    host: 'app.example.com',
    domains: ['app.example.com'],
    trigger: 'manual' as const,
    challenge: 'http-01' as const,
    ca: 'letsencrypt',
    status: 'succeeded' as const,
    failureCode: null,
    detail: null,
    checklist: check,
    certificateId: 'cert-1',
    startedAt: '2026-01-01T00:00:00.000Z',
    finishedAt: '2026-01-01T00:01:00.000Z',
}

describe('TLS network mappers', () => {
    it('projects certificate fields explicitly and never carries key or chain material', () => {
        const row = {
            ...certificate(),
            // Defensive: the fleet contract has no such fields; if one ever appears it must not pass through.
            certificateChainPem: '-----BEGIN CERTIFICATE-----',
            privateKeySealed: '-----BEGIN PRIVATE KEY-----',
        }
        const mapped = toNetworkTlsCertificate(row)
        expect(mapped).toEqual(certificate())
        expect(mapped.domains).not.toBe(row.domains)
        expect(JSON.stringify(mapped)).not.toContain('BEGIN')
        expect('certificateChainPem' in mapped).toBe(false)
        expect('privateKeySealed' in mapped).toBe(false)
    })

    it('maps assignments, settings and checklists without sharing arrays', () => {
        expect(toNetworkTlsCertificateAssignment(assignment)).toEqual(
            assignment
        )
        const mappedSettings = toNetworkTlsSettings(settings)
        expect(mappedSettings).toEqual(settings)
        expect(mappedSettings.policy).not.toBe(settings.policy)
        expect(mappedSettings.policy.cipherSuites).not.toBe(
            settings.policy.cipherSuites
        )
        expect(toNetworkCertificateReachabilityCheck(check)).toEqual(check)
        expect(toNetworkCertificateReachabilityCheck(check).checks).not.toBe(
            check.checks
        )
    })

    it('maps renewal attempts and nested checklists', () => {
        const mapped = toNetworkCertificateRenewalAttempt(attempt)
        expect(mapped).toEqual(attempt)
        expect(mapped.domains).not.toBe(attempt.domains)
        expect(mapped.checklist).not.toBe(attempt.checklist)
    })

    it('maps mutation results and nullable certificates', () => {
        expect(
            toNetworkTlsCertificateUploadResult({
                certificate: certificate(),
                assignment,
                applied,
            })
        ).toEqual({ certificate: certificate(), assignment, applied })
        expect(
            toNetworkTlsCertificateUploadResult({
                certificate: certificate(),
                assignment: null,
                applied,
            }).assignment
        ).toBeNull()
        expect(
            toNetworkTlsCertificateAssignResult({ assignment, applied })
        ).toEqual({ assignment, applied })
        expect(
            toNetworkTlsCertificateRevokeResult({
                certificate: certificate({ status: 'revoked' }),
                removedAssignments: 2,
                applied,
            })
        ).toEqual({
            certificate: certificate({ status: 'revoked' }),
            removedAssignments: 2,
            applied,
        })
        expect(toNetworkTlsSettingsUpdateResult({ settings, applied })).toEqual(
            { settings, applied }
        )
        expect(
            toNetworkIssueCertificateOutput({
                attempt,
                certificate: certificate(),
            })
        ).toEqual({ attempt, certificate: certificate() })
        expect(
            toNetworkIssueCertificateOutput({ attempt, certificate: null })
                .certificate
        ).toBeNull()
    })
})

describe('TLS audit facts', () => {
    it('names the resource kind and changed field names per action', () => {
        expect(tlsAuditResourceType('tls.settings.update')).toBe('tls_settings')
        expect(tlsAuditResourceType('tls.certificate.upload')).toBe(
            'tls_certificate'
        )
        expect(tlsAuditChangedKeys('tls.certificate.upload')).toEqual([
            'host',
            'version',
        ])
        expect(tlsAuditChangedKeys('tls.certificate.assign')).toEqual([
            'hostname',
        ])
        expect(tlsAuditChangedKeys('tls.certificate.revoke')).toEqual([
            'status',
            'reason',
        ])
        expect(tlsAuditChangedKeys('tls.settings.update')).toEqual([
            'policy',
            'acme',
        ])
        expect(tlsAuditChangedKeys('tls.certificate.issue')).toEqual([
            'domain',
            'wildcard',
        ])
        for (const action of [
            'tls.certificate.upload',
            'tls.certificate.assign',
            'tls.certificate.revoke',
            'tls.settings.update',
            'tls.certificate.issue',
        ] as const) {
            const keys = tlsAuditChangedKeys(action).join(' ')
            expect(keys).not.toMatch(/key|chain|pem|secret|token|password/i)
        }
    })

    it('records only the safe summary and path metadata', async () => {
        const recorded: unknown[] = []
        const fakeAudit = {
            recordQuietly: (input: unknown) => {
                recorded.push(input)
                return Effect.void
            },
        }
        await Effect.runPromise(
            recordTlsAudit(
                'tls.certificate.upload',
                {
                    resourceId: 'cert-1',
                    host: 'app.example.com',
                    version: 2,
                    summary: tlsAuditSummary({
                        summary:
                            'Uploaded TLS certificate v2 for app.example.com.',
                    }),
                },
                {
                    actorUserId: 'u1',
                    actorLabel: 'Operator',
                    path: '/network/certificates/managed/upload',
                }
            ).pipe(
                Effect.provideService(PlatformAuditService, fakeAudit as never),
                Effect.provideService(PlatformAuditRepository, {} as never),
                Effect.provideService(DatabasePort, {} as never)
            )
        )
        expect(recorded).toEqual([
            {
                actorUserId: 'u1',
                actorLabel: 'Operator',
                action: 'tls.certificate.upload',
                resourceType: 'tls_certificate',
                resourceId: 'cert-1',
                serviceId: null,
                summary: 'Uploaded TLS certificate v2 for app.example.com.',
                metadata: {
                    method: 'POST',
                    path: '/network/certificates/managed/upload',
                    status: 200,
                    changedKeys: ['host', 'version'],
                },
            },
        ])
        expect(JSON.stringify(recorded)).not.toContain('BEGIN')
    })

    it('keeps the audit summary free of secret material', () => {
        const summary = tlsAuditSummary({
            summary:
                'Revoked TLS certificate v2 for app.example.com; removed 1 assignment(s).',
        })
        expect(summary).toContain('app.example.com')
        expect(summary).not.toMatch(/BEGIN|PRIVATE KEY|CERTIFICATE/)
    })
})

describe('TLS contract schemas', () => {
    it('accepts the documented input shapes and rejects an invalid policy', () => {
        expect(
            networkTlsSettingsUpdateInputSchema.parse({
                policy: settings.policy,
                acme: settings.acme,
                rowVersion: 1,
            })
        ).toBeTruthy()
        expect(
            networkTlsSettingsUpdateInputSchema.safeParse({
                policy: { ...settings.policy, minVersion: '1.1' },
                acme: settings.acme,
                rowVersion: 1,
            }).success
        ).toBe(false)
        expect(
            networkTlsCertificateUploadInputSchema.parse({
                host: 'app.example.com',
                certificateChainPem: 'chain',
                privateKeyPem: 'key',
                assignHostname: null,
            })
        ).toBeTruthy()
        expect(
            networkCheckCertificateReachabilityInputSchema.parse({
                domain: 'app.example.com',
            })
        ).toEqual({ domain: 'app.example.com' })
        expect(
            networkIssueCertificateInputSchema.parse({
                domain: 'example.com',
                wildcard: true,
                dnsProviderId: 'provider-1',
            })
        ).toEqual({
            domain: 'example.com',
            wildcard: true,
            dnsProviderId: 'provider-1',
        })
        expect(networkCertificateReachabilityCheckSchema.parse(check)).toEqual(
            check
        )
    })
})
