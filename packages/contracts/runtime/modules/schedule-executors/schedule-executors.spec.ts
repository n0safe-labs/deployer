import { describe, expect, it } from 'vitest'

import { scheduleExecutorsContract } from './contracts'
import {
    scheduleExecutorConfigSchema,
    scheduleExecutorConfigureBodySchema,
    scheduleExecutorDeleteQuerySchema,
} from './schemas'

describe('schedule executor contracts', () => {
    it('mounts status, operations, configure, update, suspend, resume, trigger, sync and delete', () => {
        expect(Object.keys(scheduleExecutorsContract)).toEqual([
            'status',
            'operations',
            'configure',
            'update',
            'suspend',
            'resume',
            'trigger',
            'sync',
            'delete',
        ])
    })

    it('strictly rejects caller-supplied ownership labels, tenant ids and credentials', () => {
        expect(
            scheduleExecutorConfigSchema.safeParse({
                provider: 'kubernetes',
                clusterId: 'cluster-a',
                namespace: 'jobs',
            }).success
        ).toBe(true)
        for (const extra of [
            { labels: { 'deployer.managed': 'true' } },
            { organizationId: 'other-org' },
            { projectId: '11111111-1111-4111-8111-111111111111' },
            { serviceId: '11111111-1111-4111-8111-111111111111' },
            { token: 'secret' },
        ]) {
            expect(
                scheduleExecutorConfigSchema.safeParse({
                    provider: 'kubernetes',
                    clusterId: 'cluster-a',
                    namespace: 'jobs',
                    ...extra,
                }).success
            ).toBe(false)
        }
    })

    it('requires idempotency keys and positive expected row versions', () => {
        expect(
            scheduleExecutorConfigureBodySchema.safeParse({
                provider: 'nomad',
                datacenter: 'dc1',
                idempotencyKey: 'key-1',
            }).success
        ).toBe(true)
        expect(
            scheduleExecutorConfigureBodySchema.safeParse({
                provider: 'nomad',
                datacenter: 'dc1',
            }).success
        ).toBe(false)
        expect(
            scheduleExecutorDeleteQuerySchema.safeParse({
                provider: 'kubernetes',
                expectedRowVersion: '0',
                idempotencyKey: 'key-1',
            }).success
        ).toBe(false)
        expect(
            scheduleExecutorDeleteQuerySchema.safeParse({
                provider: 'kubernetes',
                expectedRowVersion: '2',
                idempotencyKey: 'key-1',
            }).success
        ).toBe(true)
    })
})
