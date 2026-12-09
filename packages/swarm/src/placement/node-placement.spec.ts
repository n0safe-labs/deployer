import { describe, expect, it } from 'vitest'

import {
    parsePlacementPolicyLabel,
    planCrossRegionFailover,
    planRegionPlacement,
    toSwarmPlacement,
} from './node-placement'

/** CLUSTER-022: a control-only node never runs user workloads. */
const NON_CONTROL = 'node.labels.deployer.node.role != control'
const REGION = 'node.labels.deployer.region'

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

    it('does not add a refusal key when no region is refused', () => {
        const plan = toSwarmPlacement({
            policy: 'default',
            regions: ['eu-1'],
        })
        expect(plan.constraints).toEqual([NON_CONTROL, `${REGION} == eu-1`])
        expect('refusal' in plan).toBe(false)
    })

    it('attaches the region refusal only when refused', () => {
        const plan = toSwarmPlacement({
            policy: 'default',
            regions: ['eu-1'],
            availableRegions: ['us-1'],
        })
        expect(plan.refusal).toContain("'eu-1'")
        expect(plan.constraints).toEqual([NON_CONTROL, `${REGION} == eu-1`])
    })

    it('delegates multi-region planning and refuses without failover', () => {
        const plan = toSwarmPlacement({
            policy: 'default',
            regions: ['eu-1', 'us-1'],
        })
        expect(plan.refusal).toBe(
            'Multi-region placement needs allowCrossRegionFailover, or pin one region.'
        )
    })
})

describe('planRegionPlacement', () => {
    it('keeps the policy plan when no region is requested', () => {
        expect(
            planRegionPlacement({
                policy: 'exclude-ingress',
            })
        ).toEqual({
            constraints: [NON_CONTROL, 'node.labels.deployer.ingress != true'],
            preferences: [],
            warnings: [],
        })
    })

    it('pins exactly one region with a hard constraint', () => {
        expect(
            planRegionPlacement({
                policy: 'default',
                regions: ['eu-1'],
            })
        ).toEqual({
            constraints: [NON_CONTROL, `${REGION} == eu-1`],
            preferences: [],
            warnings: [],
        })
    })

    it('refuses a single region the fleet does not report, naming it', () => {
        const plan = planRegionPlacement({
            policy: 'default',
            regions: ['eu-1'],
            availableRegions: ['us-1', 'us-2'],
        })
        expect(plan.refusal).toBe(
            "Region 'eu-1' is not available (available: 'us-1', 'us-2')."
        )
        expect(plan.warnings).toEqual([])
    })

    it('refuses multiple regions unless failover is explicitly allowed', () => {
        const plan = planRegionPlacement({
            policy: 'default',
            regions: ['eu-1', 'us-1'],
            allowCrossRegionFailover: false,
        })
        expect(plan.refusal).toBe(
            'Multi-region placement needs allowCrossRegionFailover, or pin one region.'
        )
        expect(plan.constraints).toEqual([NON_CONTROL])
        expect(plan.preferences).toEqual([])
    })

    it('adds a region-present constraint and a spread preference with failover', () => {
        const plan = planRegionPlacement({
            policy: 'default',
            regions: ['eu-1', 'us-1'],
            allowCrossRegionFailover: true,
        })
        expect(plan.refusal).toBeUndefined()
        expect(plan.constraints).toEqual([NON_CONTROL, `${REGION} != ''`])
        expect(plan.preferences).toEqual([{ spreadDescriptor: REGION }])
        expect(plan.warnings).toEqual([])
    })

    it('does not duplicate the prefer-region spread preference', () => {
        const plan = planRegionPlacement({
            policy: 'prefer-region',
            regions: ['eu-1', 'us-1'],
            allowCrossRegionFailover: true,
        })
        expect(plan.preferences).toEqual([{ spreadDescriptor: REGION }])
    })

    it('refuses every missing region by name', () => {
        const plan = planRegionPlacement({
            policy: 'default',
            regions: ['eu-1', 'ap-1', 'us-1'],
            allowCrossRegionFailover: true,
            availableRegions: ['us-1'],
        })
        expect(plan.refusal).toBe(
            "Regions 'eu-1', 'ap-1' are not available (available: 'us-1')."
        )
    })

    it('warns when replicas cannot cover every region', () => {
        const plan = planRegionPlacement({
            policy: 'default',
            regions: ['eu-1', 'us-1'],
            allowCrossRegionFailover: true,
            replicas: 1,
        })
        expect(plan.refusal).toBeUndefined()
        expect(plan.warnings).toEqual([
            'Replica count (1) is lower than the number of placement regions (2); a second copy cannot be placed in every region.',
        ])
    })

    it('does not warn when replicas cover every region', () => {
        const plan = planRegionPlacement({
            policy: 'default',
            regions: ['eu-1', 'us-1'],
            allowCrossRegionFailover: true,
            replicas: 2,
        })
        expect(plan.warnings).toEqual([])
    })

    it('drops blank/duplicate region names instead of planning for them', () => {
        expect(
            planRegionPlacement({
                policy: 'default',
                regions: [' eu-1 ', 'eu-1', ''],
            })
        ).toEqual({
            constraints: [NON_CONTROL, `${REGION} == eu-1`],
            preferences: [],
            warnings: [],
        })
    })
})

describe('planCrossRegionFailover', () => {
    it('refuses when the environment did not opt in', () => {
        expect(
            planCrossRegionFailover({
                allowCrossRegionFailover: false,
                fromRegion: 'eu-1',
                regions: ['eu-1', 'us-1'],
                healthyRegions: ['us-1'],
            })
        ).toEqual({
            allowed: false,
            code: 'policy-disabled',
            reason: 'Cross-region failover is disabled for this environment.',
        })
    })

    it('refuses an unknown source region', () => {
        const decision = planCrossRegionFailover({
            allowCrossRegionFailover: true,
            fromRegion: 'ap-1',
            regions: ['eu-1', 'us-1'],
            healthyRegions: ['us-1'],
        })
        expect(decision).toMatchObject({
            allowed: false,
            code: 'unknown-source',
        })
        expect(decision.allowed ? '' : decision.reason).toContain("'ap-1'")
    })

    it('refuses when there is no second configured region', () => {
        expect(
            planCrossRegionFailover({
                allowCrossRegionFailover: true,
                fromRegion: 'eu-1',
                regions: ['eu-1'],
                healthyRegions: ['eu-1'],
            })
        ).toMatchObject({ allowed: false, code: 'no-second-region' })
    })

    it('refuses when no other region is healthy', () => {
        const decision = planCrossRegionFailover({
            allowCrossRegionFailover: true,
            fromRegion: 'eu-1',
            regions: ['eu-1', 'us-1', 'ap-1'],
            healthyRegions: ['eu-1'],
        })
        expect(decision).toMatchObject({
            allowed: false,
            code: 'no-healthy-target',
        })
        expect(decision.allowed ? '' : decision.reason).toContain(
            "candidates: 'us-1', 'ap-1'"
        )
    })

    it('picks the first healthy configured target without inventing one', () => {
        expect(
            planCrossRegionFailover({
                allowCrossRegionFailover: true,
                fromRegion: 'eu-1',
                regions: ['eu-1', 'us-1', 'ap-1'],
                healthyRegions: ['ap-1'],
            })
        ).toEqual({
            allowed: true,
            fromRegion: 'eu-1',
            toRegion: 'ap-1',
        })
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
