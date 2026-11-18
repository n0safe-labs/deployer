import { describe, expect, it } from 'vitest'

import { diffMembership, diffRules } from './environment-diff'
import type { EnvironmentRules } from './environment-diff'

const rules = (patch: Partial<EnvironmentRules> = {}): EnvironmentRules => ({
    profiles: [],
    autoDeployEnabled: true,
    deploymentStrategy: 'rolling',
    healthGate: 'strict',
    startupMode: 'parallel',
    replicas: { min: 1, max: 1 },
    trafficPolicy: {
        maxErrorRatePercent: 5,
        maxLatencyMs: 1000,
        allowCrossRegionFailover: false,
    },
    ...patch,
})

describe('environment-diff', () => {
    it('flattens nested rules and flags only the fields that differ', () => {
        const rows = diffRules(
            rules(),
            rules({ healthGate: 'warn', replicas: { min: 1, max: 4 } })
        )
        expect(rows.find((r) => r.key === 'healthGate')).toMatchObject({
            label: 'Health gate',
            from: 'strict',
            to: 'warn',
            changed: true,
        })
        expect(rows.find((r) => r.key === 'replicas.max')).toMatchObject({
            from: '1',
            to: '4',
            changed: true,
        })
        expect(rows.filter((r) => r.changed)).toHaveLength(2)
    })

    it('keeps only services enabled on at least one side', () => {
        const rows = diffMembership(
            [
                { id: 'a', name: 'web' },
                { id: 'b', name: 'api' },
                { id: 'c', name: 'worker' },
            ],
            [
                { serviceId: 'a', environmentId: 'prod', isEnabled: true },
                { serviceId: 'b', environmentId: 'qa', isEnabled: true },
                { serviceId: 'c', environmentId: 'prod', isEnabled: false },
            ],
            'prod',
            'qa'
        )
        expect(rows.map((r) => r.name)).toEqual(['web', 'api'])
        expect(rows[0]).toMatchObject({ inFrom: true, inTo: false })
    })
})
