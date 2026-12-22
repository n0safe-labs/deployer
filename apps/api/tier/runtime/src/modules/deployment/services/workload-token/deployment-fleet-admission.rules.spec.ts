import { describe, expect, it } from 'vitest'

import {
    evaluateFleetAdmission,
    evaluateFleetNodeAdmission,
    evaluateFleetProjectQuota,
    extractFleetAdmissionWorkload,
    type FleetAdmissionClusterNode,
    type FleetAdmissionSnapshot,
    type FleetAdmissionWorkload,
} from './deployment-fleet-admission.rules'
import {
    DeploymentFleetAdmissionDependencyError,
    DeploymentFleetAdmissionError,
    fleetAdmissionErrorForRefusal,
} from './workload-credential-lifecycle.errors'

const node = (
    overrides: Partial<FleetAdmissionClusterNode> = {}
): FleetAdmissionClusterNode => ({
    nodeId: 'node-a',
    status: 'active',
    healthy: true,
    maxCpuMillicores: 4000,
    maxMemoryMb: 4096,
    ...overrides,
})

const allocation = (
    overrides: Partial<FleetAdmissionSnapshot['allocations'][number]> = {}
) => ({
    allocationId: 'alloc-a',
    serverNodeId: 'node-a',
    allocationMode: 'shared_slice',
    cpuMillicores: 2000,
    memoryMb: 2048,
    maxServices: 4,
    isEnabled: true,
    ...overrides,
})

const workload = (
    overrides: Partial<FleetAdmissionWorkload> = {}
): FleetAdmissionWorkload => ({
    cpuMillicores: 1000,
    memoryMb: 512,
    replicas: 1,
    services: 1,
    ...overrides,
})

const snapshot = (
    overrides: Partial<FleetAdmissionSnapshot> = {}
): FleetAdmissionSnapshot => ({
    allocations: [allocation()],
    drainStates: [],
    reservations: [],
    ...overrides,
})

describe('evaluateFleetNodeAdmission', () => {
    it('allows a workload that fits the enabled allocation and node ceiling', () => {
        expect(
            evaluateFleetNodeAdmission(node(), snapshot(), workload())
        ).toEqual({
            nodeId: 'node-a',
            allowed: true,
            refusal: null,
        })
    })

    it('bounds available capacity by the smaller node ceiling', () => {
        // Allocation 8000m exceeds a 2500m ceiling; 2000m still fits but 3000m does not.
        const facts = snapshot({
            allocations: [allocation({ cpuMillicores: 8000, memoryMb: 8192 })],
        })
        expect(
            evaluateFleetNodeAdmission(
                node({ maxCpuMillicores: 2500, maxMemoryMb: 4096 }),
                facts,
                workload({ cpuMillicores: 2000 })
            ).allowed
        ).toBe(true)
        const refused = evaluateFleetNodeAdmission(
            node({ maxCpuMillicores: 2500, maxMemoryMb: 4096 }),
            facts,
            workload({ cpuMillicores: 3000 })
        )
        expect(refused.allowed).toBe(false)
        expect(refused.refusal).toMatchObject({
            code: 'allocation_exceeded',
            resource: 'cpu',
            nodeId: 'node-a',
            limit: 2500,
            available: 2500,
        })
    })

    it('refuses CPU and memory over-allocation using requested replicas total', () => {
        const cpuRefusal = evaluateFleetNodeAdmission(
            node(),
            snapshot(),
            workload({ cpuMillicores: 1200, replicas: 2 })
        ).refusal
        expect(cpuRefusal).toMatchObject({
            code: 'allocation_exceeded',
            resource: 'cpu',
            requested: 2400,
            limit: 2000,
            available: 2000,
        })
        expect(cpuRefusal?.reason).toContain('allocation_exceeded')

        const memoryRefusal = evaluateFleetNodeAdmission(
            node(),
            snapshot(),
            workload({ cpuMillicores: 100, memoryMb: 1500, replicas: 2 })
        ).refusal
        expect(memoryRefusal).toMatchObject({
            code: 'allocation_exceeded',
            resource: 'memory',
            requested: 3000,
            limit: 2048,
            available: 2048,
        })
    })

    it('subtracts existing reservations from remaining capacity and service cap', () => {
        const refusedCpu = evaluateFleetNodeAdmission(
            node(),
            snapshot({
                reservations: [
                    {
                        nodeId: 'node-a',
                        cpuMillicores: 1500,
                        memoryMb: 256,
                        services: 1,
                    },
                ],
            }),
            workload({ cpuMillicores: 1000 })
        )
        expect(refusedCpu.refusal).toMatchObject({
            code: 'allocation_exceeded',
            resource: 'cpu',
            available: 500,
            requested: 1000,
        })

        const refusedServices = evaluateFleetNodeAdmission(
            node(),
            snapshot({
                allocations: [allocation({ maxServices: 2 })],
                reservations: [
                    {
                        nodeId: 'node-a',
                        cpuMillicores: 0,
                        memoryMb: 0,
                        services: 2,
                    },
                ],
            }),
            workload()
        )
        expect(refusedServices.refusal).toMatchObject({
            code: 'allocation_exceeded',
            resource: 'services',
            requested: 3,
            limit: 2,
            available: 0,
        })
    })

    it('refuses disabled and missing allocations once even one allocation row exists', () => {
        const disabled = evaluateFleetNodeAdmission(
            node(),
            snapshot({
                allocations: [allocation({ isEnabled: false })],
            }),
            workload()
        )
        expect(disabled.refusal).toMatchObject({
            code: 'allocation_disabled',
            nodeId: 'node-a',
            allocationId: 'alloc-a',
        })

        const missing = evaluateFleetNodeAdmission(
            node(),
            snapshot({
                allocations: [allocation({ serverNodeId: 'node-b' })],
            }),
            workload()
        )
        expect(missing.refusal).toMatchObject({
            code: 'allocation_disabled',
            nodeId: 'node-a',
        })
    })

    it('refuses a zero allocation instead of treating it as unlimited', () => {
        const result = evaluateFleetNodeAdmission(
            node(),
            snapshot({ allocations: [allocation({ cpuMillicores: 0 })] }),
            workload()
        )
        expect(result.refusal).toMatchObject({
            code: 'allocation_exceeded',
            resource: 'cpu',
            available: 0,
        })
    })

    it('refuses missing node ceilings with node_capacity_unknown naming the dependency', () => {
        const missingCpu = evaluateFleetNodeAdmission(
            node({ maxCpuMillicores: null }),
            snapshot(),
            workload()
        )
        expect(missingCpu.refusal).toMatchObject({
            code: 'node_capacity_unknown',
            nodeId: 'node-a',
            dependency: 'cluster_nodes.maxCpuMillicores',
        })
        expect(missingCpu.refusal?.manualPath).toContain('maxCpuMillicores')

        const missingBoth = evaluateFleetNodeAdmission(
            node({ maxCpuMillicores: undefined, maxMemoryMb: null }),
            snapshot(),
            workload()
        )
        expect(missingBoth.refusal?.code).toBe('node_capacity_unknown')
        expect(missingBoth.refusal?.dependency).toContain(
            'cluster_nodes.maxCpuMillicores'
        )
        expect(missingBoth.refusal?.dependency).toContain(
            'cluster_nodes.maxMemoryMb'
        )
    })

    it('refuses draining, paused, paused-availability and unhealthy nodes typed', () => {
        expect(
            evaluateFleetNodeAdmission(
                node(),
                snapshot({
                    drainStates: [{ nodeId: 'node-a', state: 'draining' }],
                }),
                workload()
            ).refusal?.code
        ).toBe('node_draining')
        expect(
            evaluateFleetNodeAdmission(
                node({ status: 'draining' }),
                snapshot(),
                workload()
            ).refusal?.code
        ).toBe('node_draining')
        expect(
            evaluateFleetNodeAdmission(
                node(),
                snapshot({
                    drainStates: [{ nodeId: 'node-a', state: 'paused' }],
                }),
                workload()
            ).refusal?.code
        ).toBe('node_cordoned')
        expect(
            evaluateFleetNodeAdmission(
                node({ availability: 'pause' }),
                snapshot(),
                workload()
            ).refusal?.code
        ).toBe('node_cordoned')
        expect(
            evaluateFleetNodeAdmission(
                node({ healthy: false }),
                snapshot(),
                workload()
            ).refusal?.code
        ).toBe('node_cordoned')
    })

    it('preserves legacy admission when no allocation rows exist', () => {
        const result = evaluateFleetAdmission({
            nodes: [node(), node({ nodeId: 'node-b', maxCpuMillicores: null })],
            snapshot: snapshot({ allocations: [] }),
            workload: workload({ cpuMillicores: 100_000 }),
        })
        expect(result.allowedNodeIds).toEqual(['node-a', 'node-b'])
        expect(result.refusals).toEqual([])
    })

    it('returns allowed nodes and per-node refusals for a mixed candidate set', () => {
        const result = evaluateFleetAdmission({
            nodes: [
                node(),
                node({
                    nodeId: 'node-b',
                    maxCpuMillicores: null,
                }),
            ],
            snapshot: snapshot({
                allocations: [
                    allocation(),
                    allocation({
                        allocationId: 'alloc-b',
                        serverNodeId: 'node-b',
                    }),
                ],
            }),
            workload: workload(),
        })
        expect(result.allowedNodeIds).toEqual(['node-a'])
        expect(result.refusals).toHaveLength(1)
        expect(result.refusals[0]).toMatchObject({
            code: 'node_capacity_unknown',
            nodeId: 'node-b',
        })
    })
})

describe('evaluateFleetProjectQuota', () => {
    it('refuses CPU, memory, replica and service quotas with quota_exceeded', () => {
        expect(
            evaluateFleetProjectQuota({
                settings: { maxCpuLimit: '0.5' },
                workload: workload({ cpuMillicores: 1000 }),
            })
        ).toMatchObject({
            code: 'quota_exceeded',
            resource: 'cpu',
            requested: 1000,
            limit: 500,
        })
        expect(
            evaluateFleetProjectQuota({
                settings: { maxMemoryLimit: '256MB' },
                workload: workload({ memoryMb: 512 }),
            })
        ).toMatchObject({
            code: 'quota_exceeded',
            resource: 'memory',
            requested: 512,
            limit: 256,
        })
        expect(
            evaluateFleetProjectQuota({
                settings: { maxReplicasPerService: 2 },
                workload: workload({ replicas: 3 }),
            })
        ).toMatchObject({
            code: 'quota_exceeded',
            resource: 'replicas',
            requested: 3,
            limit: 2,
        })
        expect(
            evaluateFleetProjectQuota({
                settings: { maxServicesPerProject: 2 },
                usage: { services: 2 },
                workload: workload(),
            })
        ).toMatchObject({
            code: 'quota_exceeded',
            resource: 'services',
            requested: 3,
            limit: 2,
        })
    })

    it('uses plan entitlements and existing usage for quota decisions', () => {
        expect(
            evaluateFleetProjectQuota({
                settings: {},
                plan: {
                    services: 5,
                    storageBytes: 1024,
                    deploysPerMonth: 2,
                },
                usage: { deploysThisMonth: 2 },
                workload: workload(),
            })
        ).toMatchObject({
            code: 'quota_exceeded',
            resource: 'deploys',
            requested: 3,
            limit: 2,
        })
        expect(
            evaluateFleetProjectQuota({
                settings: {},
                plan: {
                    services: 5,
                    storageBytes: 1024,
                    deploysPerMonth: 2,
                },
                usage: {
                    services: 1,
                    storageBytes: 2048,
                    deploysThisMonth: 0,
                },
                workload: workload(),
            })
        ).toMatchObject({
            code: 'quota_exceeded',
            resource: 'storage',
            requested: 2048,
            limit: 1024,
        })
    })

    it('allows a workload within policy or when no policy is configured', () => {
        expect(
            evaluateFleetProjectQuota({
                settings: { maxCpuLimit: '2', maxMemoryLimit: '1GB' },
                workload: workload({ cpuMillicores: 1000, memoryMb: 512 }),
            })
        ).toBeNull()
        expect(
            evaluateFleetProjectQuota({
                settings: null,
                workload: workload({ cpuMillicores: 99_000 }),
            })
        ).toBeNull()
    })
})

describe('extractFleetAdmissionWorkload', () => {
    it('reads sealed plan per-replica resources and replicas', () => {
        expect(
            extractFleetAdmissionWorkload({
                manifest: {
                    plan: {
                        runtimeRunnerOptions: {
                            cpuShares: 1.5,
                            memoryLimitBytes: 768 * 1024 * 1024,
                            replicas: 3,
                        },
                    },
                },
            })
        ).toEqual({
            cpuMillicores: 1500,
            memoryMb: 768,
            replicas: 3,
            services: 1,
        })
    })

    it('falls back to effective config resources and defaults replicas to one', () => {
        expect(
            extractFleetAdmissionWorkload({
                effectiveConfig: {
                    resources: { cpu: '0.5', memory: '256m' },
                },
            })
        ).toEqual({
            cpuMillicores: 500,
            memoryMb: 256,
            replicas: 1,
            services: 1,
        })
    })
})

describe('fleet admission error classification', () => {
    it('maps quota/allocation refusals to a permanent validation error and missing ceiling to dependency_missing', () => {
        const allocationError = fleetAdmissionErrorForRefusal({
            code: 'allocation_exceeded',
            reason: 'denied',
            resource: 'cpu',
            requested: 2,
            limit: 1,
        })
        expect(allocationError).toBeInstanceOf(DeploymentFleetAdmissionError)
        expect(allocationError.kind).toBe('validation')
        expect(allocationError.code).toBe('allocation_exceeded')
        expect(allocationError.publicData()).toMatchObject({
            code: 'allocation_exceeded',
            resource: 'cpu',
            requested: 2,
            limit: 1,
        })

        const dependencyError = fleetAdmissionErrorForRefusal({
            code: 'node_capacity_unknown',
            reason: 'no ceiling',
            nodeId: 'node-a',
            dependency: 'cluster_nodes.maxCpuMillicores',
        })
        expect(dependencyError).toBeInstanceOf(
            DeploymentFleetAdmissionDependencyError
        )
        expect(dependencyError.kind).toBe('dependency_missing')
        expect(dependencyError.code).toBe('node_capacity_unknown')
    })
})
