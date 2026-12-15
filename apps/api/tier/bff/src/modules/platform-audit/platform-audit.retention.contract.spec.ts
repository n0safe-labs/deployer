import { describe, expect, it } from 'vitest'

import {
    metricStoreStatusSchema,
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
