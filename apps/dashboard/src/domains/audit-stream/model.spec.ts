import { describe, expect, it } from 'vitest'

import type {
    AuditSiemCheckpoint,
    AuditSiemDelivery,
    AuditSiemSink,
    AuditSiemStatus,
} from '@deployer/bff-contracts/modules/audit-stream/audit-stream'

import {
    classifyAuditStreamError,
    createFormToInput,
    deliveryRows,
    deliveryView,
    checkpointView,
    parsePrefixList,
    parseSourceList,
    safeEndpointDisplay,
    sinkRows,
    sinkView,
    statusView,
} from './model'

const NOW = '2026-12-16T12:00:00.000Z'
const ID = '11111111-1111-4111-8111-111111111111'

function sink(overrides: Partial<AuditSiemSink> = {}): AuditSiemSink {
    return {
        id: ID,
        organizationId: null,
        scope: 'platform',
        name: 'Production SIEM',
        kind: 'splunk_hec',
        endpoint: 'https://93.184.216.34:8088',
        config: { tls: false },
        filter: {
            sources: ['platform_audit'],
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
        ...overrides,
    }
}

function checkpoint(
    overrides: Partial<AuditSiemCheckpoint> = {}
): AuditSiemCheckpoint {
    return {
        sinkId: ID,
        source: 'platform_audit',
        lastDeliveredId: 10,
        lastDeliveredAt: NOW,
        leaseOwner: null,
        leaseExpiresAt: null,
        nextAttemptAt: NOW,
        consecutiveFailures: 0,
        lastAttemptAt: NOW,
        lastAttemptStatus: 'delivered',
        lastHttpStatus: 200,
        lastError: null,
        updatedAt: NOW,
        latestEventId: 12,
        lagEvents: 2,
        ...overrides,
    }
}

function delivery(
    overrides: Partial<AuditSiemDelivery> = {}
): AuditSiemDelivery {
    return {
        id: '22222222-2222-4222-8222-222222222222',
        sinkId: ID,
        source: 'platform_audit',
        batchKey: 'abc123',
        firstEventId: 1,
        lastEventId: 10,
        eventCount: 10,
        attempt: 1,
        status: 'delivered',
        httpStatus: 200,
        error: null,
        startedAt: NOW,
        finishedAt: NOW,
        deliveredAt: NOW,
        createdAt: NOW,
        ...overrides,
    }
}

describe('audit stream dashboard model', () => {
    it('maps sinks without ever exposing secrets or URL credentials', () => {
        const view = sinkView(
            sink({
                endpoint: 'https://user:secret@93.184.216.34:8088?token=leak',
            })
        )
        expect(view.endpoint).toBe('https://93.184.216.34:8088/')
        expect(JSON.stringify(view)).not.toContain('secret')
        expect(JSON.stringify(view)).not.toContain('token=leak')
        expect(view.meta).toContain('Splunk HEC')
        expect(view.meta).toContain('Platform')
        expect(view.credentialLabel).toContain('write-only')
        expect(sinkRows({ items: [sink()] })).toHaveLength(1)
        expect(sinkRows(undefined)).toEqual([])
        expect(safeEndpointDisplay('93.184.216.34:6514')).toBe(
            '93.184.216.34:6514'
        )
    })

    it('keeps unknown lag distinct from real zero lag and formats checkpoint state', () => {
        expect(checkpointView(checkpoint({ lagEvents: 0 })).lagLabel).toBe('0')
        const unknown = checkpointView(
            checkpoint({ latestEventId: null, lagEvents: null })
        )
        expect(unknown.unknownLag).toBe(true)
        expect(unknown.lagLabel).toContain('Unknown')
        expect(unknown.tone).toBe('idle')
        const failed = checkpointView(
            checkpoint({
                lastAttemptStatus: 'failed',
                consecutiveFailures: 3,
                lastHttpStatus: 503,
                lastError: 'HTTP 503',
            })
        )
        expect(failed.tone).toBe('fault')
        expect(failed.lastErrorLabel).toBe('HTTP 503')
        expect(failed.lastHttpStatusLabel).toBe('503')
        expect(
            checkpointView(
                checkpoint({
                    leaseOwner: 'worker-1',
                    leaseExpiresAt: NOW,
                })
            ).leaseLabel
        ).toContain('worker-1')
        expect(checkpointView(checkpoint()).leaseLabel).toContain('No active')
        const status: AuditSiemStatus = {
            sink: sink(),
            checkpoints: [checkpoint()],
            generatedAt: NOW,
        }
        expect(statusView(status).checkpoints).toHaveLength(1)
        expect(
            statusView({
                ...status,
                sink: sink({ enabled: false }),
                checkpoints: [checkpoint()],
            }).checkpoints[0]?.tone
        ).toBe('idle')
    })

    it('maps payment ledger attempts honestly', () => {
        const ok = deliveryView(delivery())
        expect(ok.statusLabel).toBe('Delivered')
        expect(ok.tone).toBe('live')
        expect(ok.rangeLabel).toContain('1–10')
        expect(ok.httpLabel).toBe('HTTP 200')
        const failed = deliveryView(
            delivery({
                status: 'failed',
                httpStatus: null,
                error: 'timed out',
                deliveredAt: null,
                attempt: 2,
            })
        )
        expect(failed.statusLabel).toBe('Failed')
        expect(failed.tone).toBe('fault')
        expect(failed.httpLabel).toContain('No HTTP')
        expect(failed.deliveredLabel).toContain('Not delivered')
        expect(
            deliveryRows({ items: [delivery()], generatedAt: NOW })
        ).toHaveLength(1)
        expect(deliveryRows(undefined)).toEqual([])
    })

    it('parses bounded prefix/source lists and builds create input', () => {
        expect(parsePrefixList('service., deploy. , service.,,, ')).toEqual([
            'service.',
            'deploy.',
        ])
        expect(
            parsePrefixList(
                Array.from({ length: 40 }, (_, i) => `p${String(i)}`).join(',')
            )
        ).toHaveLength(32)
        expect(parseSourceList('auth_audit, unknown, platform_audit')).toEqual([
            'auth_audit',
            'platform_audit',
        ])
        expect(parseSourceList('')).toEqual(['platform_audit'])
        const input = createFormToInput({
            name: '  SIEM ',
            organizationId: ' ',
            kind: 'webhook',
            endpoint: ' https://93.184.216.34/hook ',
            credential: ' signing-secret ',
            sourcesText: 'platform_audit, auth_audit',
            actionPrefixesText: 'service.',
            resourceTypePrefixesText: 'service',
            tls: true,
            batchSizeText: '50',
        })
        expect(input).toMatchObject({
            name: 'SIEM',
            kind: 'webhook',
            endpoint: 'https://93.184.216.34/hook',
            credential: 'signing-secret',
            config: { tls: false },
            filter: {
                sources: ['platform_audit', 'auth_audit'],
                actionPrefixes: ['service.'],
                resourceTypePrefixes: ['service'],
            },
            batchSize: 50,
        })
        expect(input).not.toHaveProperty('organizationId')
        expect(
            createFormToInput({
                name: 'Syslog',
                organizationId: 'org-a',
                kind: 'syslog_tcp',
                endpoint: '93.184.216.34:6514',
                credential: 'should-not-send',
                sourcesText: '',
                actionPrefixesText: '',
                resourceTypePrefixesText: '',
                tls: true,
                batchSizeText: '100',
            })
        ).toMatchObject({
            organizationId: 'org-a',
            kind: 'syslog_tcp',
            config: { tls: true },
        })
        expect(
            createFormToInput({
                name: '',
                organizationId: '',
                kind: 'webhook',
                endpoint: 'https://93.184.216.34/hook',
                credential: '',
                sourcesText: '',
                actionPrefixesText: '',
                resourceTypePrefixesText: '',
                tls: false,
                batchSizeText: '100',
            })
        ).toBeNull()
        expect(
            createFormToInput({
                name: 'Bad batch',
                organizationId: '',
                kind: 'webhook',
                endpoint: 'https://93.184.216.34/hook',
                credential: '',
                sourcesText: '',
                actionPrefixesText: '',
                resourceTypePrefixesText: '',
                tls: false,
                batchSizeText: '501',
            })
        ).toBeNull()
    })

    it('classifies typed sink refusals and stale conflicts', () => {
        const unreachable = classifyAuditStreamError({
            code: 'BAD_GATEWAY',
            status: 502,
            message:
                'sink_unreachable: dependency outbound_network is unavailable (connect ECONNREFUSED)',
            data: {
                code: 'sink_unreachable',
                dependency: 'outbound_network',
                manualPath: 'Check egress',
            },
        })
        expect(unreachable.kind).toBe('unreachable')
        expect(unreachable.title).toBe('Sink unreachable')
        expect(unreachable.message).toContain('outbound_network')
        expect(unreachable.message).toContain('Check egress')
        const auth = classifyAuditStreamError({
            code: 'BAD_GATEWAY',
            status: 502,
            message: 'sink_auth_failed: HTTP 401 from the sink',
            data: { code: 'sink_auth_failed', httpStatus: 401 },
        })
        expect(auth.kind).toBe('authFailed')
        expect(auth.title).toBe('Sink rejected the credential')
        expect(auth.message).toContain('HTTP 401')
        expect(
            classifyAuditStreamError({ code: 'FORBIDDEN', status: 403 }).kind
        ).toBe('forbidden')
        expect(
            classifyAuditStreamError({ code: 'NOT_FOUND', status: 404 }).kind
        ).toBe('notFound')
        expect(
            classifyAuditStreamError({
                code: 'CONFLICT',
                status: 409,
                message: 'This audit SIEM sink changed elsewhere.',
            }).kind
        ).toBe('stale')
        expect(
            classifyAuditStreamError({
                code: 'BAD_REQUEST',
                status: 400,
                message: 'sink_endpoint_invalid: query string refused',
            }).kind
        ).toBe('validation')
        expect(
            classifyAuditStreamError({
                code: 'FAILED_DEPENDENCY',
                status: 424,
                message: 'dependency missing',
            }).kind
        ).toBe('dependency')
        expect(classifyAuditStreamError(null).kind).toBe('unknown')
    })
})
