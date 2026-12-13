import { describe, expect, it } from 'vitest'

import type { FleetNode } from '@deployer/bff-contracts'

import {
    failoverTargets,
    regionCoverage,
    regionLabel,
    regionReadiness,
    regionTone,
    UNASSIGNED_REGION,
} from './regions-model'

function node(over: Partial<FleetNode>): FleetNode {
    return {
        id: 'registry-node',
        swarmNodeId: 'swarm-node',
        name: 'node',
        hostname: null,
        serverUrl: null,
        presence: 'online',
        scheduling: 'schedulable',
        role: 'worker',
        isMaster: false,
        isIngress: false,
        platformRole: null,
        labels: {},
        revoked: false,
        engineState: 'active',
        lastSeenAt: null,
        agentVersion: null,
        cpuUsage: null,
        memoryUsage: null,
        runningContainers: null,
        ceilingCpuMillicores: null,
        ceilingMemoryMb: null,
        committedCpuMillicores: null,
        committedMemoryMb: null,
        committedServices: null,
        actions: [],
        ...over,
    }
}

describe('region label', () => {
    it('reads the region label and names an empty one explicitly', () => {
        expect(
            regionLabel(node({ labels: { 'deployer.region': 'eu-1' } }))
        ).toBe('eu-1')
        expect(regionLabel(node({ labels: {} }))).toBe(UNASSIGNED_REGION)
        expect(
            regionLabel(node({ labels: { 'deployer.region': '   ' } }))
        ).toBe(UNASSIGNED_REGION)
    })

    it('tones a named region as live and unassigned as idle', () => {
        expect(regionTone('eu-1')).toBe('live')
        expect(regionTone(UNASSIGNED_REGION)).toBe('idle')
    })
})

describe('regionCoverage', () => {
    it('groups nodes and counts healthy/schedulable per region', () => {
        expect(
            regionCoverage([
                node({
                    id: 'a',
                    labels: { 'deployer.region': 'us-1' },
                }),
                node({
                    id: 'b',
                    labels: { 'deployer.region': 'us-1' },
                    presence: 'offline',
                    scheduling: 'drained',
                }),
                node({
                    id: 'c',
                    labels: { 'deployer.region': 'eu-1' },
                    presence: 'this-node',
                }),
            ])
        ).toEqual([
            {
                region: 'eu-1',
                unassigned: false,
                total: 1,
                healthy: 1,
                schedulable: 1,
            },
            {
                region: 'us-1',
                unassigned: false,
                total: 2,
                healthy: 1,
                schedulable: 1,
            },
        ])
    })

    it('lists unassigned nodes explicitly, after the named regions', () => {
        expect(
            regionCoverage([
                node({ id: 'a', labels: {} }),
                node({
                    id: 'b',
                    labels: { 'deployer.region': 'eu-1' },
                    scheduling: 'paused',
                }),
            ])
        ).toEqual([
            {
                region: 'eu-1',
                unassigned: false,
                total: 1,
                healthy: 1,
                schedulable: 0,
            },
            {
                region: UNASSIGNED_REGION,
                unassigned: true,
                total: 1,
                healthy: 1,
                schedulable: 1,
            },
        ])
    })

    it('does not invent a region group for an empty fleet', () => {
        expect(regionCoverage([])).toEqual([])
    })
})

describe('regionReadiness', () => {
    it('accepts a single requested region', () => {
        expect(
            regionReadiness({
                regions: ['eu-1'],
                availableRegions: ['eu-1', 'us-1'],
            })
        ).toEqual({ ok: true, refusals: [], warnings: [] })
    })

    it('refuses a missing single region with the server wording', () => {
        expect(
            regionReadiness({
                regions: ['eu-1'],
                availableRegions: ['us-1'],
            })
        ).toEqual({
            ok: false,
            refusals: ["Region 'eu-1' is not available (available: 'us-1')."],
            warnings: [],
        })
    })

    it('refuses multiple regions without failover', () => {
        expect(
            regionReadiness({
                regions: ['eu-1', 'us-1'],
                allowCrossRegionFailover: false,
            })
        ).toEqual({
            ok: false,
            refusals: [
                'Multi-region placement needs allowCrossRegionFailover, or pin one region.',
            ],
            warnings: [],
        })
    })

    it('refuses every missing region and does not add a replica warning', () => {
        expect(
            regionReadiness({
                regions: ['eu-1', 'ap-1', 'us-1'],
                allowCrossRegionFailover: true,
                availableRegions: ['us-1'],
                replicas: 1,
            })
        ).toEqual({
            ok: false,
            refusals: [
                "Regions 'eu-1', 'ap-1' are not available (available: 'us-1').",
            ],
            warnings: [],
        })
    })

    it('warns when replicas cannot cover every region', () => {
        expect(
            regionReadiness({
                regions: ['eu-1', 'us-1'],
                allowCrossRegionFailover: true,
                replicas: 1,
            })
        ).toEqual({
            ok: true,
            refusals: [],
            warnings: [
                'Replica count (1) is lower than the number of placement regions (2); a second copy cannot be placed in every region.',
            ],
        })
    })

    it('is ok with no regions; the deploy simply stays unpinned', () => {
        expect(regionReadiness({ regions: [] })).toEqual({
            ok: true,
            refusals: [],
            warnings: [],
        })
    })
})

describe('failoverTargets', () => {
    it('refuses when the environment did not opt in', () => {
        expect(
            failoverTargets({
                regions: ['eu-1', 'us-1'],
                healthyRegions: ['us-1'],
                fromRegion: 'eu-1',
                allowCrossRegionFailover: false,
            })
        ).toEqual({
            allowed: false,
            code: 'policy-disabled',
            reason: 'Cross-region failover is disabled for this environment.',
        })
    })

    it('refuses an unknown source region', () => {
        expect(
            failoverTargets({
                regions: ['eu-1', 'us-1'],
                healthyRegions: ['us-1'],
                fromRegion: 'ap-1',
                allowCrossRegionFailover: true,
            })
        ).toMatchObject({ allowed: false, code: 'unknown-source' })
    })

    it('distinguishes no second region from no healthy target', () => {
        expect(
            failoverTargets({
                regions: ['eu-1'],
                healthyRegions: ['eu-1'],
                fromRegion: 'eu-1',
                allowCrossRegionFailover: true,
            })
        ).toMatchObject({ allowed: false, code: 'no-second-region' })

        const noTarget = failoverTargets({
            regions: ['eu-1', 'us-1'],
            healthyRegions: ['eu-1'],
            fromRegion: 'eu-1',
            allowCrossRegionFailover: true,
        })
        expect(noTarget).toMatchObject({
            allowed: false,
            code: 'no-healthy-target',
        })
        expect(noTarget.allowed ? '' : noTarget.reason).toContain(
            "candidates: 'us-1'"
        )
    })

    it('lists every healthy configured target in region order', () => {
        expect(
            failoverTargets({
                regions: ['eu-1', 'us-1', 'ap-1'],
                healthyRegions: ['ap-1', 'us-1'],
                fromRegion: 'eu-1',
                allowCrossRegionFailover: true,
            })
        ).toEqual({
            allowed: true,
            fromRegion: 'eu-1',
            targets: ['us-1', 'ap-1'],
        })
    })
})
