import { describe, expect, it } from 'vitest'

import {
    boundedTierParallelism,
    parseTierSseFanout,
    planTierReplicas,
    planTierRollingUpdate,
    sharedTierFanoutEnabled,
    tierReplicaFlags,
} from './tier-replica-policy'

describe('tier replica policy', () => {
    it('parses postgres and redis as shared fan-out and local as the default', () => {
        expect(parseTierSseFanout(undefined)).toBe('local')
        expect(parseTierSseFanout('local')).toBe('local')
        expect(parseTierSseFanout('redis')).toBe('redis')
        expect(parseTierSseFanout(' REDIS ')).toBe('redis')
        expect(parseTierSseFanout('postgres')).toBe('postgres')
        expect(parseTierSseFanout('POSTGRES')).toBe('postgres')
        expect(
            tierReplicaFlags({
                DEPLOYER_TIER_HA: 'true',
                DEPLOYER_TIER_STATEFUL_REPLICAS: '3',
                DEPLOYER_SSE_FANOUT: 'postgres',
            })
        ).toEqual({
            ha: true,
            statelessReplicas: 2,
            statefulReplicas: 3,
            sseFanout: 'postgres',
        })
    })

    it('enables stateful replicas for postgres and redis fan-out only under HA', () => {
        const postgres = {
            ha: true,
            statelessReplicas: 2,
            statefulReplicas: 3,
            sseFanout: 'postgres' as const,
        }
        const redis = { ...postgres, sseFanout: 'redis' as const }
        const local = { ...postgres, sseFanout: 'local' as const }
        expect(sharedTierFanoutEnabled(postgres)).toBe(true)
        expect(sharedTierFanoutEnabled(redis)).toBe(true)
        expect(sharedTierFanoutEnabled(local)).toBe(false)

        for (const app of ['bff', 'fleet', 'runtime', 'unknown-app']) {
            expect(planTierReplicas(app, postgres)).toBe(3)
            expect(planTierReplicas(app, redis)).toBe(3)
            expect(planTierReplicas(app, local)).toBe(1)
            expect(planTierReplicas(app, { ...postgres, ha: false })).toBe(1)
        }
        expect(planTierReplicas('health', postgres)).toBe(2)
        expect(planTierReplicas('identity', local)).toBe(2)
        expect(planTierReplicas('project', postgres)).toBe(2)
    })

    it('plans rolling config for one replica vs many', () => {
        const single = planTierRollingUpdate(1, { sseFanout: 'local' })
        expect(single.updateConfig).toEqual({
            parallelism: 1,
            delayMs: 0,
            order: 'start-first',
            failureAction: 'rollback',
        })
        expect(single.drain).toEqual({
            stopGracePeriodSeconds: 10,
            drainMs: 0,
            zeroDowntime: false,
            requiresSharedFanout: false,
        })
        expect(single.monitorMs).toBe(10_000)

        const many = planTierRollingUpdate(4, { sseFanout: 'postgres' })
        expect(many.updateConfig).toEqual({
            parallelism: 2,
            delayMs: 5_000,
            order: 'start-first',
            failureAction: 'rollback',
        })
        expect(many.drain).toEqual({
            stopGracePeriodSeconds: 30,
            drainMs: 5_000,
            zeroDowntime: true,
            requiresSharedFanout: true,
        })
        expect(many.monitorMs).toBe(30_000)
        expect(many.health).toMatchObject({
            monitorMs: 30_000,
            intervalMs: 10_000,
            timeoutMs: 5_000,
            retries: 3,
            startPeriodMs: 30_000,
        })
        expect(single.updateConfig).not.toEqual(many.updateConfig)
    })

    it('bounds parallelism to replicas-1 and a ceiling of two', () => {
        expect(boundedTierParallelism(1)).toBe(1)
        expect(boundedTierParallelism(2)).toBe(1)
        expect(boundedTierParallelism(3)).toBe(2)
        expect(boundedTierParallelism(20)).toBe(2)
        expect(boundedTierParallelism(0)).toBe(1)
        expect(boundedTierParallelism(Number.NaN)).toBe(1)
    })
})
