import { describe, expect, it } from 'vitest'

import {
    bffRetentionScopeSchema,
    metricStoreStatusSchema,
    platformAuditEventSchema,
    platformAuditFilterSchema,
    platformAuditLegalHoldApproveSchema,
    platformAuditLegalHoldCreateSchema,
    platformAuditLegalHoldRejectSchema,
    platformAuditLegalHoldSchema,
    platformAuditRetentionPolicySchema,
    platformAuditRetentionUpdateSchema,
    retentionEnforcementRunSchema,
    retentionScopeSchema,
} from '@deployer/bff-contracts'

const ALL_SCOPES = [
    'platform_audit',
    'auth_audit',
    'runtime_logs',
    'metric_samples',
    'metric_rollups',
    'docker_activity',
    'request_events',
    'log_drain_deliveries',
] as const

describe('the retention scope contracts', () => {
    it('accepts every persisted retention scope', () => {
        for (const scope of ALL_SCOPES) {
            expect(retentionScopeSchema.parse(scope)).toBe(scope)
        }
    })

    it('includes retentionHours on the stored policy view', () => {
        const policy = platformAuditRetentionPolicySchema.parse({
            id: '11111111-1111-4111-8111-111111111111',
            scope: 'metric_samples',
            enabled: true,
            retentionDays: 2,
            retentionHours: 12,
            maxRows: null,
            updatedBy: null,
            createdAt: '2026-12-09T12:00:00.000Z',
            updatedAt: '2026-12-09T12:00:00.000Z',
        })
        expect(policy.retentionHours).toBe(12)
    })

    it('accepts degraded runs and their notChecked names', () => {
        const run = retentionEnforcementRunSchema.parse({
            id: 1,
            scope: 'metric_samples',
            trigger: 'manual',
            status: 'degraded',
            cutoff: '2026-12-09T12:00:00.000Z',
            eligible: null,
            deleted: null,
            blockedByHold: null,
            checkpointId: null,
            error: 'metric_samples table is missing',
            notChecked: ['metric_samples:metric_samples'],
            startedAt: '2026-12-09T12:00:00.000Z',
            finishedAt: '2026-12-09T12:00:01.000Z',
        })
        expect(run.status).toBe('degraded')
        expect(run.notChecked).toEqual(['metric_samples:metric_samples'])
    })

    it('accepts the dry_run trigger and all BFF enforcement scopes', () => {
        const run = retentionEnforcementRunSchema.parse({
            id: 2,
            scope: 'auth_audit',
            trigger: 'dry_run',
            status: 'succeeded',
            cutoff: '2026-12-09T12:00:00.000Z',
            eligible: 2,
            deleted: 0,
            blockedByHold: 0,
            checkpointId: null,
            error: null,
            notChecked: [],
            startedAt: '2026-12-09T12:00:00.000Z',
            finishedAt: '2026-12-09T12:00:01.000Z',
        })
        expect(run.trigger).toBe('dry_run')
        expect(bffRetentionScopeSchema.parse('auth_audit')).toBe('auth_audit')
        expect(bffRetentionScopeSchema.parse('runtime_logs')).toBe(
            'runtime_logs'
        )
    })
})

describe('the platform audit correlation contracts', () => {
    const TRACEPARENT =
        '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01'

    it('exposes nullable correlation fields on events and filters', () => {
        const event = platformAuditEventSchema.parse({
            id: 1,
            occurredAt: '2026-12-09T12:00:00.000Z',
            actorUserId: null,
            actorLabel: 'System',
            action: 'service.create',
            resourceType: 'service',
            resourceId: null,
            projectId: null,
            serviceId: null,
            summary: 'Created',
            metadata: {},
            ip: null,
            userAgent: null,
            correlationId: 'corr-1',
            requestId: 'req-1',
            traceparent: TRACEPARENT,
            prevHash: null,
            hash: 'a'.repeat(64),
        })
        expect(event.correlationId).toBe('corr-1')
        expect(event.requestId).toBe('req-1')
        expect(event.traceparent).toBe(TRACEPARENT)

        const filter = platformAuditFilterSchema.parse({
            correlationId: ' corr-1 ',
            requestId: 'req-1',
            traceparent: TRACEPARENT,
        })
        expect(filter).toMatchObject({
            correlationId: 'corr-1',
            requestId: 'req-1',
            traceparent: TRACEPARENT,
        })
    })
})

describe('the legal hold governance contracts', () => {
    const baseHold = {
        id: '11111111-1111-4111-8111-111111111111',
        organizationId: null,
        scope: 'platform_audit' as const,
        actorUserId: null,
        resourceType: null,
        resourceId: 'svc-1',
        projectId: null,
        windowFrom: null,
        windowTo: null,
        reason: 'Litigation hold',
        createdBy: 'admin-1',
        requestedBy: 'admin-1',
        approvedBy: null,
        approvedAt: null,
        rejectedBy: null,
        rejectedAt: null,
        rejectionReason: null,
        status: 'pending' as const,
        releasedBy: null,
        releasedAt: null,
        createdAt: '2026-12-09T12:00:00.000Z',
        active: false,
    }

    it('requires governance fields and accepts every status', () => {
        expect(platformAuditLegalHoldSchema.parse(baseHold)).toMatchObject({
            status: 'pending',
            active: false,
            requestedBy: 'admin-1',
        })
        for (const status of [
            'pending',
            'active',
            'rejected',
            'released',
        ] as const) {
            expect(
                platformAuditLegalHoldSchema.parse({ ...baseHold, status })
                    .status
            ).toBe(status)
        }
        expect(
            platformAuditLegalHoldSchema.safeParse({
                ...baseHold,
                organizationId: 'org-1',
                status: 'active',
                active: true,
                approvedBy: 'admin-2',
                approvedAt: '2026-12-09T12:05:00.000Z',
            }).success
        ).toBe(true)
    })

    it('validates create request, approve, reject and reject reason', () => {
        expect(
            platformAuditLegalHoldCreateSchema.parse({
                scope: 'platform_audit',
                organizationId: ' org-1 ',
                resourceId: 'svc-1',
                reason: 'Litigation hold',
            })
        ).toMatchObject({ organizationId: 'org-1' })
        expect(
            platformAuditLegalHoldCreateSchema.safeParse({
                scope: 'platform_audit',
                reason: 'No subject',
            }).success
        ).toBe(false)
        expect(platformAuditLegalHoldApproveSchema.parse({})).toEqual({
            reason: undefined,
        })
        expect(
            platformAuditLegalHoldApproveSchema.parse({ reason: ' ok ' })
        ).toEqual({ reason: 'ok' })
        expect(
            platformAuditLegalHoldRejectSchema.safeParse({ reason: '   ' })
                .success
        ).toBe(false)
        expect(
            platformAuditLegalHoldRejectSchema.parse({ reason: 'No basis' })
        ).toEqual({ reason: 'No basis' })
    })
})

describe('the retention policy update contract', () => {
    it('keeps the seven-day floor for audit and runtime logs', () => {
        expect(
            platformAuditRetentionUpdateSchema.safeParse({
                scope: 'platform_audit',
                enabled: true,
                retentionDays: 6,
            }).success
        ).toBe(false)
        expect(
            platformAuditRetentionUpdateSchema.safeParse({
                scope: 'runtime_logs',
                enabled: true,
                retentionDays: 7,
                maxRows: 10_000,
            }).success
        ).toBe(true)
    })

    it('allows one-day windows on the new store scopes', () => {
        for (const scope of [
            'metric_samples',
            'metric_rollups',
            'docker_activity',
            'request_events',
            'log_drain_deliveries',
        ] as const) {
            expect(
                platformAuditRetentionUpdateSchema.safeParse({
                    scope,
                    enabled: true,
                    retentionDays: 1,
                }).success
            ).toBe(true)
        }
    })

    it('accepts retentionHours only for metric_samples within 1..720', () => {
        expect(
            platformAuditRetentionUpdateSchema.safeParse({
                scope: 'metric_samples',
                enabled: true,
                retentionDays: 2,
                retentionHours: 720,
            }).success
        ).toBe(true)
        expect(
            platformAuditRetentionUpdateSchema.safeParse({
                scope: 'metric_samples',
                enabled: true,
                retentionDays: 2,
                retentionHours: 721,
            }).success
        ).toBe(false)
        expect(
            platformAuditRetentionUpdateSchema.safeParse({
                scope: 'metric_rollups',
                enabled: true,
                retentionDays: 30,
                retentionHours: 12,
            }).success
        ).toBe(false)
        expect(
            platformAuditRetentionUpdateSchema.safeParse({
                scope: 'docker_activity',
                enabled: true,
                retentionDays: 7,
                retentionHours: null,
            }).success
        ).toBe(true)
    })

    it('allows maxRows only for runtime_logs', () => {
        expect(
            platformAuditRetentionUpdateSchema.safeParse({
                scope: 'platform_audit',
                enabled: true,
                retentionDays: 30,
                maxRows: 10_000,
            }).success
        ).toBe(false)
        expect(
            platformAuditRetentionUpdateSchema.safeParse({
                scope: 'metric_samples',
                enabled: true,
                retentionDays: 2,
                maxRows: 10_000,
            }).success
        ).toBe(false)
    })
})

describe('the metric store status contract', () => {
    it('reports policy-backed retention sources and configuration errors', () => {
        const status = metricStoreStatusSchema.parse({
            running: true,
            lastSuccessAt: null,
            lastStartedAt: null,
            lastFinishedAt: null,
            lastError: null,
            sampledContainers: 0,
            writtenSamples: 0,
            oldestSampleAt: null,
            newestSampleAt: null,
            rawRetentionHours: 12,
            rawRetentionSource: 'policy',
            rollupBucketSeconds: 300,
            rollupRetentionDays: 90,
            rollupRetentionSource: 'policy',
            configurationError: null,
            generatedAt: '2026-12-09T12:00:00.000Z',
        })
        expect(status.rawRetentionSource).toBe('policy')
        expect(status.rollupRetentionSource).toBe('policy')
    })
})
