import { describe, expect, it } from 'vitest'

import {
    auditSiemCreateSchema,
    auditSiemFilterSchema,
    auditSiemRetryPolicySchema,
    auditSiemSinkSchema,
    auditSiemTestBodySchema,
    auditSiemUpdateSchema,
    auditStreamContract,
    validateAuditSiemEndpoint,
} from './audit-stream'

const NOW = '2026-12-16T12:00:00.000Z'
const ID = '11111111-1111-4111-8111-111111111111'

const sink = {
    id: ID,
    organizationId: null,
    scope: 'platform' as const,
    name: 'Splunk',
    kind: 'splunk_hec' as const,
    endpoint: 'https://93.184.216.34:8088',
    config: { tls: false },
    filter: {
        sources: ['platform_audit' as const],
        actionPrefixes: [],
        resourceTypePrefixes: [],
    },
    retryPolicy: {
        maxAttempts: 5,
        backoffBaseMs: 1000,
        backoffMaxMs: 60000,
        timeoutMs: 10000,
    },
    batchSize: 100,
    hasCredential: true,
    enabled: true,
    lastTestAt: null,
    lastTestStatus: null,
    lastTestError: null,
    createdBy: 'user-1',
    updatedBy: 'user-1',
    rowVersion: 1,
    createdAt: NOW,
    updatedAt: NOW,
}

describe('audit stream contract', () => {
    it('mounts all sink procedures on the dedicated router', () => {
        expect(Object.keys(auditStreamContract)).toEqual(
            expect.arrayContaining([
                'list',
                'get',
                'create',
                'update',
                'enable',
                'disable',
                'delete',
                'test',
                'rotateCredential',
                'status',
                'deliveries',
            ])
        )
        expect(auditStreamContract.create['~orpc'].errorMap).toBeDefined()
    })

    it('validates kind-specific endpoints and refuses credentials/query strings', () => {
        expect(
            validateAuditSiemEndpoint('webhook', 'https://example.com/hook')
        ).toBeNull()
        expect(
            validateAuditSiemEndpoint('splunk_hec', 'http://93.184.216.34:8088')
        ).toBeNull()
        expect(
            validateAuditSiemEndpoint('syslog_tcp', '93.184.216.34:6514')
        ).toBeNull()
        expect(
            validateAuditSiemEndpoint(
                'syslog_tcp',
                '[2001:4860:4860::8888]:6514'
            )
        ).toBeNull()
        expect(
            validateAuditSiemEndpoint('webhook', 'ftp://example.com/hook')
        ).toContain('http')
        expect(
            validateAuditSiemEndpoint(
                'webhook',
                'https://user:pass@example.com/hook'
            )
        ).toContain('credentials')
        expect(
            validateAuditSiemEndpoint(
                'webhook',
                'https://example.com/hook?token=secret'
            )
        ).toContain('query')
        expect(
            validateAuditSiemEndpoint(
                'webhook',
                'https://example.com/hook#frag'
            )
        ).toContain('query')
        expect(
            validateAuditSiemEndpoint('syslog_tcp', 'udp://example.com:514')
        ).not.toBeNull()
        expect(
            validateAuditSiemEndpoint('syslog_tcp', 'example.com:99999')
        ).toContain('port')
    })

    it('enforces retry, filter, batch and credential bounds', () => {
        expect(
            auditSiemRetryPolicySchema.safeParse({
                ...sink.retryPolicy,
                timeoutMs: 999,
            }).success
        ).toBe(false)
        expect(
            auditSiemRetryPolicySchema.safeParse({
                ...sink.retryPolicy,
                backoffBaseMs: 2000,
                backoffMaxMs: 1000,
            }).success
        ).toBe(false)
        expect(auditSiemFilterSchema.safeParse({ sources: [] }).success).toBe(
            false
        )
        expect(
            auditSiemFilterSchema.safeParse({
                sources: ['platform_audit', 'platform_audit'],
            }).success
        ).toBe(false)
        expect(
            auditSiemFilterSchema.safeParse({
                sources: ['platform_audit'],
                actionPrefixes: [''],
            }).success
        ).toBe(false)
        const parsed = auditSiemCreateSchema.parse({
            name: ' webhook ',
            kind: 'webhook',
            endpoint: 'https://93.184.216.34/hook',
            credential: 'super-secret-token',
        })
        expect(parsed.name).toBe('webhook')
        expect(parsed.config).toEqual({ tls: false })
        expect(parsed.filter.sources).toEqual(['platform_audit'])
        expect(parsed.retryPolicy).toEqual(sink.retryPolicy)
        expect(parsed.batchSize).toBe(100)
        expect(
            auditSiemCreateSchema.safeParse({
                name: 'syslog',
                kind: 'syslog_tcp',
                endpoint: '93.184.216.34:6514',
                credential: 'not-allowed',
            }).success
        ).toBe(false)
        expect(
            auditSiemCreateSchema.safeParse({
                name: 'webhook',
                kind: 'webhook',
                endpoint: 'https://93.184.216.34/hook',
                config: { tls: true },
            }).success
        ).toBe(false)
        expect(
            auditSiemUpdateSchema.safeParse({ rowVersion: 1, batchSize: 501 })
                .success
        ).toBe(false)
        expect(auditSiemUpdateSchema.safeParse({ rowVersion: 0 }).success).toBe(
            false
        )
        expect(auditSiemTestBodySchema.parse({})).toEqual({})
    })

    it('never exposes a credential field on the sink read shape', () => {
        const keys = Object.keys(auditSiemSinkSchema.shape)
        expect(keys).not.toContain('credential')
        expect(keys).not.toContain('credentialSealed')
        expect(keys).toContain('hasCredential')
        const view = auditSiemSinkSchema.parse(sink)
        expect(JSON.stringify(view)).not.toContain('secret')
    })
})
