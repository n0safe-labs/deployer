import { describe, expect, it } from 'vitest'

import {
    authorizeMutateSink,
    authorizeReadSink,
    buildAuditSiemBatch,
    buildAuditSiemBatchRequest,
    buildAuditSiemTestEndpointRequest,
    eventDedupeKey,
    interpretAuditSiemTransportResult,
    mapAuthAuditEvent,
    mapPlatformAuditEvent,
    matchesAuditSiemFilter,
    normalizeAuditSiemFilterInput,
    parseSyslogEndpoint,
    retryBackoffMs,
    sanitizeAuditSiemError,
    validateAuditSiemEndpoint,
    type AuditSiemActor,
} from './audit-stream.rules'
import { makeEvent } from './testing/audit-stream.fake'

const SINK = {
    id: '11111111-1111-4111-8111-111111111111',
    name: 'Collector',
    kind: 'webhook' as const,
    endpoint: 'https://93.184.216.34/hook',
    config: { tls: false },
    retryPolicy: {
        maxAttempts: 5,
        backoffBaseMs: 1000,
        backoffMaxMs: 60_000,
        timeoutMs: 10_000,
    },
}

describe('audit stream rules', () => {
    it('validates endpoints per kind with SSRF refusal and injectable resolution', async () => {
        expect(
            await validateAuditSiemEndpoint(
                'webhook',
                'https://93.184.216.34/hook'
            )
        ).toEqual({ ok: true, endpoint: 'https://93.184.216.34/hook' })
        expect(
            (
                await validateAuditSiemEndpoint(
                    'webhook',
                    'https://93.184.216.34/hook?token=secret'
                )
            ).ok
        ).toBe(false)
        expect(
            (
                await validateAuditSiemEndpoint(
                    'webhook',
                    'https://user:pass@93.184.216.34/hook'
                )
            ).ok
        ).toBe(false)
        expect(
            (
                await validateAuditSiemEndpoint(
                    'webhook',
                    'https://127.0.0.1/hook'
                )
            ).ok
        ).toBe(false)
        expect(
            (await validateAuditSiemEndpoint('syslog_tcp', '127.0.0.1:6514')).ok
        ).toBe(false)
        expect(
            await validateAuditSiemEndpoint(
                'syslog_tcp',
                'collector.example.test:6514',
                {
                    resolve: () =>
                        Promise.resolve([
                            { address: '93.184.216.34', family: 4 },
                        ]),
                }
            )
        ).toEqual({
            ok: true,
            endpoint: 'collector.example.test:6514',
        })
        expect(parseSyslogEndpoint('[2001:4860:4860::8888]:6514')).toEqual({
            host: '2001:4860:4860::8888',
            port: 6514,
        })
    })

    it('redacts secrets in payloads and error sentences', () => {
        const event = mapAuthAuditEvent({
            id: 7,
            action: 'api-key-created',
            actorId: 'user-1',
            targetId: null,
            ip: '203.0.113.5',
            userAgent: 'test',
            detail: {
                name: 'ci',
                token: 'super-secret-token',
                nested: { password: 'p@ss', ok: 'visible' },
            },
            correlationId: null,
            requestId: null,
            traceparent: null,
            createdAt: new Date('2026-12-16T12:00:00.000Z'),
        })
        expect(JSON.stringify(event)).not.toContain('super-secret-token')
        expect(JSON.stringify(event)).not.toContain('p@ss')
        expect(JSON.stringify(event)).toContain('[redacted]')
        const platform = mapPlatformAuditEvent({
            id: 1,
            occurredAt: new Date('2026-12-16T12:00:00.000Z'),
            actorUserId: 'u1',
            actorLabel: 'Ada',
            action: 'service.update',
            resourceType: 'service',
            resourceId: 'svc',
            projectId: null,
            serviceId: 'svc',
            summary: 'safe',
            metadata: {
                method: 'PATCH',
                path: '/services/svc?token=leak',
                status: 200,
                changedKeys: ['image'],
                evil: 'not-allowlisted',
            },
            ip: null,
            userAgent: null,
            correlationId: null,
            requestId: null,
            traceparent: null,
            hash: 'abc',
        })
        expect(platform.metadata).toEqual({
            method: 'PATCH',
            path: '/services/svc',
            status: 200,
            changedKeys: ['image'],
        })
        const text = sanitizeAuditSiemError(
            'Authorization: Splunk top-secret-value failed Bearer abc',
            ['top-secret-value']
        )
        expect(text).not.toContain('top-secret-value')
        expect(text).not.toContain('abc')
    })

    it('applies filters and computes deterministic batch/dedupe keys', () => {
        const filter = normalizeAuditSiemFilterInput({
            sources: ['platform_audit', 'platform_audit'],
            actionPrefixes: [' service.', 'service.'],
            resourceTypePrefixes: [],
        })
        expect(filter.ok).toBe(true)
        expect(filter.sources).toEqual(['platform_audit'])
        expect(filter.actionPrefixes).toEqual(['service.'])
        const event = makeEvent({ id: 3, source: 'platform_audit' })
        expect(
            matchesAuditSiemFilter(event, {
                sources: ['platform_audit'],
                actionPrefixes: ['service.'],
                resourceTypePrefixes: [],
            })
        ).toBe(true)
        expect(
            matchesAuditSiemFilter(event, {
                sources: ['platform_audit'],
                actionPrefixes: ['deploy.'],
                resourceTypePrefixes: [],
            })
        ).toBe(false)
        expect(
            matchesAuditSiemFilter(event, {
                sources: ['auth_audit'],
                actionPrefixes: [],
                resourceTypePrefixes: [],
            })
        ).toBe(false)
        expect(
            normalizeAuditSiemFilterInput({
                sources: [],
                actionPrefixes: [],
                resourceTypePrefixes: [],
            }).ok
        ).toBe(false)

        const batch = buildAuditSiemBatch(SINK.id, 'platform_audit', [
            event,
            makeEvent({ id: 4, source: 'platform_audit' }),
        ])
        expect(batch.batchKey).toBe(
            buildAuditSiemBatch(SINK.id, 'platform_audit', [
                event,
                makeEvent({ id: 4, source: 'platform_audit' }),
            ]).batchKey
        )
        expect(batch.events[0]?.dedupeKey).toBe(
            eventDedupeKey(SINK.id, 'platform_audit', 3)
        )
        expect(batch.events[0]?.eventId).toBe('platform_audit:3')
    })

    it('builds protocol requests with stable batch headers and signatures', () => {
        const batch = buildAuditSiemBatch(SINK.id, 'platform_audit', [
            makeEvent({ id: 9, source: 'platform_audit' }),
        ])
        const now = new Date('2026-12-16T12:00:00.000Z')
        const webhook = buildAuditSiemBatchRequest({
            sink: SINK,
            batch,
            credential: 'signing-secret',
            now,
        })
        expect(webhook.kind).toBe('http')
        if (webhook.kind === 'http') {
            expect(webhook.headers['X-Audit-Siem-Batch-Key']).toBe(
                batch.batchKey
            )
            expect(webhook.headers['X-Deployer-Audit-Signature']).toMatch(
                /^v1=[0-9a-f]{64}$/
            )
            expect(webhook.headers['X-Deployer-Audit-Signature']).not.toContain(
                'signing-secret'
            )
            expect(JSON.parse(webhook.body)).toMatchObject({
                batchKey: batch.batchKey,
                count: 1,
            })
            expect(webhook.body).not.toContain('signing-secret')
        }
        const hec = buildAuditSiemBatchRequest({
            sink: {
                ...SINK,
                kind: 'splunk_hec',
                endpoint: 'https://93.184.216.34:8088',
            },
            batch,
            credential: 'hec-token',
            now,
        })
        expect(hec.kind).toBe('http')
        if (hec.kind === 'http') {
            expect(hec.url).toBe(
                'https://93.184.216.34:8088/services/collector/event'
            )
            expect(hec.headers.Authorization).toBe('Splunk hec-token')
            expect(hec.body).toContain('"dedupeKey"')
        }
        const syslog = buildAuditSiemBatchRequest({
            sink: {
                ...SINK,
                kind: 'syslog_tcp',
                endpoint: '93.184.216.34:6514',
                config: { tls: true },
            },
            batch,
            credential: null,
            now,
        })
        expect(syslog.kind).toBe('syslog')
        if (syslog.kind === 'syslog') {
            expect(syslog.tls).toBe(true)
            expect(syslog.lines[0]).toMatch(
                /^<85>1 2026-12-16T12:00:00.000Z Collector deployer-audit - service\.update - /
            )
            expect(syslog.lines[0]).toContain(batch.batchKey)
            expect(syslog.lines[0]?.endsWith('\n')).toBe(true)
        }
        const testRequest = buildAuditSiemTestEndpointRequest(
            SINK,
            'ping',
            'signing-secret',
            now
        )
        expect(testRequest.kind).toBe('http')
        if (testRequest.kind === 'http') {
            expect(JSON.parse(testRequest.body)).toMatchObject({
                kind: 'audit_siem.test',
                message: 'ping',
            })
        }
    })

    it('maps transport results, HEC response codes and capped backoff', () => {
        expect(
            interpretAuditSiemTransportResult('webhook', {
                ok: true,
                statusCode: 204,
                body: '',
            })
        ).toEqual({ ok: true, statusCode: 204 })
        expect(
            interpretAuditSiemTransportResult('webhook', {
                ok: true,
                statusCode: 401,
                body: '',
            })
        ).toMatchObject({ ok: false, kind: 'auth_failed', statusCode: 401 })
        expect(
            interpretAuditSiemTransportResult('splunk_hec', {
                ok: true,
                statusCode: 200,
                body: '{"text":"Success","code":3}',
            })
        ).toMatchObject({ ok: false, kind: 'http_error' })
        expect(
            interpretAuditSiemTransportResult('splunk_hec', {
                ok: true,
                statusCode: 200,
                body: '{"text":"Success","code":0}',
            })
        ).toEqual({ ok: true, statusCode: 200 })
        expect(
            interpretAuditSiemTransportResult('syslog_tcp', {
                ok: true,
                statusCode: null,
                body: null,
            })
        ).toEqual({ ok: true, statusCode: null })
        expect(
            retryBackoffMs(
                {
                    maxAttempts: 5,
                    backoffBaseMs: 1000,
                    backoffMaxMs: 5000,
                },
                1
            )
        ).toBe(1000)
        expect(
            retryBackoffMs(
                {
                    maxAttempts: 5,
                    backoffBaseMs: 1000,
                    backoffMaxMs: 5000,
                },
                2
            )
        ).toBe(2000)
        expect(
            retryBackoffMs(
                {
                    maxAttempts: 5,
                    backoffBaseMs: 1000,
                    backoffMaxMs: 5000,
                },
                10
            )
        ).toBe(5000)
    })

    it('enforces sink visibility and role ceilings', () => {
        const superAdmin: AuditSiemActor = {
            userId: 's',
            label: 'S',
            role: 'superAdmin',
        }
        const adminA: AuditSiemActor = {
            userId: 'a',
            label: 'A',
            role: 'admin',
            organizationIds: ['org-a'],
        }
        const operator: AuditSiemActor = {
            userId: 'o',
            label: 'O',
            role: 'operator',
            organizationIds: ['org-a'],
        }
        expect(authorizeReadSink(adminA, null)).toBe(true)
        expect(authorizeReadSink(adminA, 'org-a')).toBe(true)
        expect(authorizeReadSink(adminA, 'org-b')).toBe(false)
        expect(authorizeReadSink(superAdmin, 'org-b')).toBe(true)
        expect(authorizeMutateSink(superAdmin, null).allowed).toBe(true)
        expect(authorizeMutateSink(adminA, null).allowed).toBe(false)
        expect(authorizeMutateSink(adminA, 'org-a').allowed).toBe(true)
        expect(authorizeMutateSink(adminA, 'org-b').allowed).toBe(false)
        expect(authorizeMutateSink(operator, 'org-a').allowed).toBe(false)
    })
})
