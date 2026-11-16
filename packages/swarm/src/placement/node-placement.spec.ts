import { describe, expect, it } from 'vitest'

import { parsePlacementPolicyLabel, toSwarmPlacement } from './node-placement'

/** CLUSTER-022: a control-only node never runs user workloads. */
const NON_CONTROL = 'node.labels.deployer.node.role != control'

describe('toSwarmPlacement', () => {
    it('default excludes control-only nodes (shared nodes otherwise)', () => {
        expect(toSwarmPlacement({ policy: 'default' })).toEqual({
            constraints: [NON_CONTROL],
            preferences: [],
        })
    })

    it('dedicated constrains to the tenant label and still excludes control nodes', () => {
        const plan = toSwarmPlacement({
            policy: 'dedicated',
            tenantId: 'project-1',
        })
        expect(plan.constraints).toEqual([
            NON_CONTROL,
            'node.labels.deployer.tenant.project-1 == true',
        ])
        expect(plan.preferences).toEqual([])
    })

    it('dedicated without tenant keeps only the control exclusion', () => {
        expect(toSwarmPlacement({ policy: 'dedicated' })).toEqual({
            constraints: [NON_CONTROL],
            preferences: [],
        })
    })

    it('exclude-ingress constrains off ingress nodes', () => {
        expect(
            toSwarmPlacement({ policy: 'exclude-ingress' }).constraints
        ).toEqual([NON_CONTROL, 'node.labels.deployer.ingress != true'])
    })

    it('prefer-region adds a spread preference and keeps the control exclusion', () => {
        const plan = toSwarmPlacement({
            policy: 'prefer-region',
            regionLabel: 'eu-1',
        })
        expect(plan.constraints).toEqual([NON_CONTROL])
        expect(plan.preferences).toEqual([
            { spreadDescriptor: 'node.labels.deployer.region' },
        ])
    })
})

describe('parsePlacementPolicyLabel', () => {
    it('parses known values', () => {
        expect(parsePlacementPolicyLabel('dedicated')).toBe('dedicated')
        expect(parsePlacementPolicyLabel('exclude-ingress')).toBe(
            'exclude-ingress'
        )
        expect(parsePlacementPolicyLabel('prefer-region')).toBe('prefer-region')
    })

    it('defaults unknown/missing', () => {
        expect(parsePlacementPolicyLabel(undefined)).toBe('default')
        expect(parsePlacementPolicyLabel('garbage')).toBe('default')
    })
})
