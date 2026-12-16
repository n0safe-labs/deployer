import { describe, expect, it } from 'vitest'

import {
    serviceScheduleCreateBodySchema,
    serviceSchedulePlacementSchema,
} from '@deployer/runtime-contracts'

const SERVICE_ID = '22222222-2222-4222-8222-222222222222'

describe('service schedule placement contract', () => {
    it('accepts the three placement providers', () => {
        expect(
            serviceSchedulePlacementSchema.parse({ provider: 'docker' })
        ).toEqual({ provider: 'docker' })
        expect(
            serviceSchedulePlacementSchema.parse({
                provider: 'kubernetes',
                clusterId: 'cluster-a',
                namespace: 'jobs',
                jobName: 'nightly-backup',
            })
        ).toMatchObject({ provider: 'kubernetes', clusterId: 'cluster-a' })
        expect(
            serviceSchedulePlacementSchema.parse({
                provider: 'nomad',
                clusterId: 'nomad-a',
                namespace: 'batch',
                datacenter: 'dc1',
                jobName: 'nightly-backup',
            })
        ).toMatchObject({ provider: 'nomad', datacenter: 'dc1' })
    })

    it('refuses an unknown provider, extra keys and malformed names', () => {
        expect(
            serviceSchedulePlacementSchema.safeParse({ provider: 'ecs' })
                .success
        ).toBe(false)
        expect(
            serviceSchedulePlacementSchema.safeParse({
                provider: 'kubernetes',
                clusterId: 'cluster-a',
                extra: true,
            }).success
        ).toBe(false)
        expect(
            serviceSchedulePlacementSchema.safeParse({
                provider: 'kubernetes',
                namespace: 'bad namespace!',
            }).success
        ).toBe(false)
        expect(
            serviceSchedulePlacementSchema.safeParse({
                provider: 'nomad',
                datacenter: '-bad',
            }).success
        ).toBe(false)
    })

    it('exposes optional placement on create and defaults omitted placement out of the body', () => {
        const without = serviceScheduleCreateBodySchema.parse({
            serviceId: SERVICE_ID,
            name: 'nightly',
            kind: 'cron',
            expression: '0 3 * * *',
            command: 'true',
        })
        expect(without.placement).toBeUndefined()

        const withPlacement = serviceScheduleCreateBodySchema.parse({
            serviceId: SERVICE_ID,
            name: 'nightly',
            kind: 'cron',
            expression: '0 3 * * *',
            command: 'true',
            placement: {
                provider: 'kubernetes',
                clusterId: 'cluster-a',
                namespace: 'jobs',
            },
        })
        expect(withPlacement.placement).toEqual({
            provider: 'kubernetes',
            clusterId: 'cluster-a',
            namespace: 'jobs',
        })
    })
})
