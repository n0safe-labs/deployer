import { describe, expect, it } from 'vitest'

import type { BffScheduleExecutorState } from '@deployer/bff-contracts/modules/schedule-executors/schedule-executors'

import {
    preserveScheduleExecutorMapping,
    preserveScheduleExecutorState,
    scheduleExecutorRefusalViewOf,
} from './schedule-executor.mapper'

const mapping = {
    id: '11111111-1111-4111-8111-111111111111',
    scheduleId: '22222222-2222-4222-8222-222222222222',
    organizationId: 'org-1',
    projectId: '33333333-3333-4333-8333-333333333333',
    serviceId: '44444444-4444-4444-8444-444444444444',
    provider: 'kubernetes' as const,
    clusterId: 'cluster-a',
    namespace: 'jobs',
    externalUid: null,
    externalName: 'nightly',
    jobName: 'nightly',
    datacenter: '',
    status: 'unknown' as const,
    specHash: 'a'.repeat(64),
    lastSyncedAt: null,
    lastError: 'provider timeout',
    refusalCode: 'upstream_failed',
    dependency: 'kubernetes-api',
    idempotencyKey: 'key-1',
    rowVersion: 2,
    createdAt: '2026-12-16T00:00:00.000Z',
    updatedAt: '2026-12-16T00:00:00.000Z',
}

const state: BffScheduleExecutorState = {
    scheduleId: mapping.scheduleId,
    mappings: [mapping],
    operations: [],
    generatedAt: '2026-12-16T01:00:00.000Z',
}

describe('BFF schedule executor mapper', () => {
    it('preserves unknown/failed mapping status and refusal fields, never faking active', () => {
        const preserved = preserveScheduleExecutorState(state)
        expect(preserved.mappings[0]).toMatchObject({
            status: 'unknown',
            lastError: 'provider timeout',
            refusalCode: 'upstream_failed',
            dependency: 'kubernetes-api',
        })
        const invalid = preserveScheduleExecutorMapping({
            ...mapping,
            status: 'healthy' as never,
        })
        expect(invalid.status).toBe('unknown')
    })

    it('extracts typed runtime refusal fields from ORPC/domain errors', () => {
        const view = scheduleExecutorRefusalViewOf({
            code: 'SCHEDULE_EXECUTOR_DEPENDENCY_MISSING',
            message: 'missing token',
            data: {
                code: 'dependency_missing',
                reason: 'NOMAD_TOKEN is missing',
                dependency: 'NOMAD_TOKEN',
                manualPath: 'Set NOMAD_TOKEN and retry.',
            },
        })
        expect(view).toEqual({
            code: 'dependency_missing',
            reason: 'NOMAD_TOKEN is missing',
            dependency: 'NOMAD_TOKEN',
            manualPath: 'Set NOMAD_TOKEN and retry.',
        })
        expect(scheduleExecutorRefusalViewOf(new Error('boom'))).toBeNull()
    })
})
