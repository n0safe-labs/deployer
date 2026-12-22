import { describe, expect, it, vi } from 'vitest'

import {
    extractPersistedPlacement,
    parsePlacementConstraint,
    resolveDeploymentCredentialPlacement,
    type PlacementClusterNode,
} from './deployment-credential-placement.resolver'
import {
    DeploymentFleetAdmissionDependencyError,
    DeploymentFleetAdmissionError,
    WorkloadCredentialTargetError,
} from './workload-credential-lifecycle.errors'
import { WorkloadCredentialSyncError } from './workload-token.errors'

import type { FleetAdmissionSnapshot } from './deployment-fleet-admission.rules'

const node = (
    overrides: Partial<PlacementClusterNode> & { readonly nodeId: string }
): PlacementClusterNode => ({
    status: 'active',
    healthy: true,
    labels: {},
    metadata: {},
    ...overrides,
})

const manifestWithPlacement = (
    placement: unknown,
    where: 'plan' | 'effectiveConfig' = 'plan'
): Record<string, unknown> =>
    where === 'plan'
        ? {
              manifest: {
                  plan: { runtimeRunnerOptions: { placement } },
              },
          }
        : {
              manifest: {
                  effectiveConfig: { placement },
              },
          }

describe('extractPersistedPlacement', () => {
    it('reads plan.runtimeRunnerOptions.placement and effectiveConfig.placement', () => {
        expect(
            extractPersistedPlacement(
                manifestWithPlacement({
                    constraints: ['node.labels.zone == eu-west'],
                    strategy: 'spread',
                })
            )
        ).toEqual({
            constraints: ['node.labels.zone == eu-west'],
            strategy: 'spread',
        })
        expect(
            extractPersistedPlacement(
                manifestWithPlacement(
                    { constraints: ['node.role != manager'] },
                    'effectiveConfig'
                )
            )
        ).toEqual({
            constraints: ['node.role != manager'],
        })
    })

    it('returns null when the manifest is missing or has no placement constraints', () => {
        expect(extractPersistedPlacement(null)).toBeNull()
        expect(extractPersistedPlacement({})).toBeNull()
        expect(
            extractPersistedPlacement({
                manifest: {
                    plan: {
                        runtimeRunnerOptions: {
                            placement: { constraints: [] },
                        },
                    },
                },
            })
        ).toBeNull()
        expect(
            extractPersistedPlacement({
                releaseManifest: {
                    effectiveConfig: { placement: { constraints: [] } },
                },
            })
        ).toBeNull()
    })
})

describe('parsePlacementConstraint', () => {
    it('parses supported node selectors with == and !=', () => {
        expect(parsePlacementConstraint('node.id == node-a')).toMatchObject({
            key: 'node.id',
            operator: '==',
            value: 'node-a',
        })
        expect(
            parsePlacementConstraint('node.hostname != host-1')
        ).toMatchObject({
            key: 'node.hostname',
            operator: '!=',
            value: 'host-1',
        })
        expect(
            parsePlacementConstraint('node.labels.topology.zone == eu-west')
        ).toMatchObject({
            key: 'node.label',
            label: 'topology.zone',
            operator: '==',
            value: 'eu-west',
        })
        expect(parsePlacementConstraint('node.role == manager')).toMatchObject({
            key: 'node.role',
            operator: '==',
            value: 'manager',
        })
    })

    it('rejects unsupported and malformed constraints naming the constraint', () => {
        for (const raw of [
            'node.platform.arch == amd64',
            'node.labels.zone = eu-west',
            'node.labels. == eu-west',
            'node.role === manager',
            'garbage',
        ]) {
            expect(() => parsePlacementConstraint(raw)).toThrow(
                WorkloadCredentialTargetError
            )
            expect(() => parsePlacementConstraint(raw)).toThrow(raw)
        }
    })
})

describe('resolveDeploymentCredentialPlacement', () => {
    const inventory: readonly PlacementClusterNode[] = [
        node({
            nodeId: 'node-a',
            swarmNodeId: 'swarm-a',
            displayName: 'host-a',
            labels: { zone: 'eu-west', tier: 'web' },
            metadata: { role: 'manager' },
        }),
        node({
            nodeId: 'node-b',
            swarmNodeId: 'swarm-b',
            hostname: 'host-b',
            labels: { zone: 'us-east', tier: 'web' },
            metadata: { role: 'worker' },
        }),
        node({
            nodeId: 'node-c',
            hostname: 'host-c',
            labels: { zone: 'eu-west', tier: 'worker' },
            metadata: { role: 'worker' },
        }),
    ]

    const resolve = (
        manifest: unknown,
        nodes: readonly PlacementClusterNode[] = inventory
    ) =>
        resolveDeploymentCredentialPlacement({
            deploymentId: 'dep-1',
            loadManifest: () => Promise.resolve(manifest),
            loadNodes: () => Promise.resolve(nodes),
        })

    it('matches node.labels.*, node.id, hostname, role and != constraints', async () => {
        await expect(
            resolve(
                manifestWithPlacement({
                    constraints: [
                        'node.labels.zone == eu-west',
                        'node.role != manager',
                    ],
                    strategy: 'spread',
                })
            )
        ).resolves.toEqual(['node-c'])

        await expect(
            resolve(
                manifestWithPlacement({
                    constraints: ['node.id == swarm-a'],
                })
            )
        ).resolves.toEqual(['node-a'])

        await expect(
            resolve(
                manifestWithPlacement({
                    constraints: ['node.hostname == host-b'],
                })
            )
        ).resolves.toEqual(['node-b'])

        await expect(
            resolve(
                manifestWithPlacement({
                    constraints: ['node.labels.tier == web'],
                })
            )
        ).resolves.toEqual(['node-a', 'node-b'])

        await expect(
            resolve(
                manifestWithPlacement(
                    { constraints: ['node.labels.zone == eu-west'] },
                    'effectiveConfig'
                )
            )
        ).resolves.toEqual(['node-a', 'node-c'])
    })

    it('returns null when no manifest or placement exists so local fallback remains', async () => {
        await expect(resolve(null)).resolves.toBeNull()
        await expect(resolve({ manifest: {} })).resolves.toBeNull()
        await expect(
            resolve(
                manifestWithPlacement({
                    constraints: [],
                    strategy: 'spread',
                })
            )
        ).resolves.toBeNull()
    })

    it('ignores inactive, unhealthy and unavailable nodes', async () => {
        await expect(
            resolve(
                manifestWithPlacement({
                    constraints: ['node.labels.zone == eu-west'],
                }),
                [
                    ...inventory,
                    node({
                        nodeId: 'node-down',
                        labels: { zone: 'eu-west' },
                        status: 'draining',
                    }),
                    node({
                        nodeId: 'node-sick',
                        labels: { zone: 'eu-west' },
                        healthy: false,
                    }),
                    node({
                        nodeId: 'node-paused',
                        labels: { zone: 'eu-west', availability: 'pause' },
                    }),
                    node({
                        nodeId: 'node-metadata-paused',
                        labels: { zone: 'eu-west' },
                        metadata: { availability: 'drain' },
                    }),
                ]
            )
        ).resolves.toEqual(['node-a', 'node-c'])
    })

    it('refuses zero matches with a typed target error naming the constraints', async () => {
        const error = await resolve(
            manifestWithPlacement({
                constraints: ['node.labels.zone == ap-south'],
            })
        ).catch((cause: unknown) => cause)
        expect(error).toBeInstanceOf(WorkloadCredentialTargetError)
        expect((error as Error).message).toContain(
            'node.labels.zone == ap-south'
        )
        expect((error as Error).message).toContain('dep-1')
    })

    it('refuses unsupported/malformed placement constraints with a typed target error', async () => {
        const error = await resolve(
            manifestWithPlacement({
                constraints: ['node.platform.arch == arm64'],
            })
        ).catch((cause: unknown) => cause)
        expect(error).toBeInstanceOf(WorkloadCredentialTargetError)
        expect((error as Error).message).toContain(
            'node.platform.arch == arm64'
        )
    })

    it('maps manifest and inventory read failures to typed sync errors', async () => {
        const manifestFailure = await resolveDeploymentCredentialPlacement({
            deploymentId: 'dep-1',
            loadManifest: () => {
                throw new Error('manifest database down')
            },
            loadNodes: () => Promise.resolve(inventory),
        }).catch((cause: unknown) => cause)
        expect(manifestFailure).toBeInstanceOf(WorkloadCredentialSyncError)
        expect((manifestFailure as Error).message).toContain('dep-1')

        const inventoryFailure = await resolveDeploymentCredentialPlacement({
            deploymentId: 'dep-1',
            loadManifest: () =>
                Promise.resolve(
                    manifestWithPlacement({
                        constraints: ['node.labels.zone == eu-west'],
                    })
                ),
            loadNodes: () => {
                throw new Error('cluster inventory down')
            },
        }).catch((cause: unknown) => cause)
        expect(inventoryFailure).toBeInstanceOf(WorkloadCredentialSyncError)
        expect((inventoryFailure as Error).message).toContain('dep-1')

        const loader = vi.fn()
        expect(loader).not.toHaveBeenCalled()
    })

    describe('fleet allocation/capacity and quota admission', () => {
        const admissionNode = (
            overrides: Partial<PlacementClusterNode> & {
                readonly nodeId: string
            }
        ): PlacementClusterNode =>
            node({
                labels: { zone: 'eu-west' },
                maxCpuMillicores: 4000,
                maxMemoryMb: 4096,
                ...overrides,
            })

        const manifestWithAdmission = (
            input: {
                readonly constraints?: readonly string[]
                readonly cpuShares?: number
                readonly memoryLimitBytes?: number
                readonly replicas?: number
            } = {}
        ) => ({
            manifest: {
                plan: {
                    runtimeRunnerOptions: {
                        cpuShares: input.cpuShares ?? 1,
                        memoryLimitBytes:
                            input.memoryLimitBytes ?? 512 * 1024 * 1024,
                        replicas: input.replicas ?? 1,
                        placement: {
                            constraints: input.constraints ?? [
                                'node.labels.zone == eu-west',
                            ],
                        },
                    },
                },
            },
        })

        const resolveWithAdmission = (
            manifest: unknown,
            snapshot: FleetAdmissionSnapshot | null,
            nodes: readonly PlacementClusterNode[]
        ) =>
            resolveDeploymentCredentialPlacement({
                deploymentId: 'dep-1',
                loadManifest: () => Promise.resolve(manifest),
                loadNodes: () => Promise.resolve(nodes),
                loadAdmission: () => Promise.resolve(snapshot),
            })

        const enabledAllocation = {
            allocationId: 'alloc-a',
            serverNodeId: 'node-a',
            allocationMode: 'shared_slice',
            cpuMillicores: 2000,
            memoryMb: 2048,
            maxServices: 2,
            isEnabled: true,
        }

        it('allows a placement target with an enabled allocation and ceiling', async () => {
            await expect(
                resolveWithAdmission(
                    manifestWithAdmission(),
                    {
                        allocations: [enabledAllocation],
                        drainStates: [],
                        reservations: [],
                    },
                    [admissionNode({ nodeId: 'node-a' })]
                )
            ).resolves.toEqual(['node-a'])
        })

        it('refuses an over-allocated CPU or memory request with a typed error', async () => {
            const nodes = [admissionNode({ nodeId: 'node-a' })]
            const cpuError = await resolveWithAdmission(
                manifestWithAdmission({ cpuShares: 1 }),
                {
                    allocations: [{ ...enabledAllocation, cpuMillicores: 500 }],
                    drainStates: [],
                },
                nodes
            ).catch((cause: unknown) => cause)
            expect(cpuError).toBeInstanceOf(DeploymentFleetAdmissionError)
            expect(cpuError).toMatchObject({
                code: 'allocation_exceeded',
                resource: 'cpu',
                nodeId: 'node-a',
                requested: 1000,
                limit: 500,
                available: 500,
            })
            expect((cpuError as Error).message).toContain('allocation_exceeded')

            const memoryError = await resolveWithAdmission(
                manifestWithAdmission({
                    memoryLimitBytes: 512 * 1024 * 1024,
                }),
                {
                    allocations: [{ ...enabledAllocation, memoryMb: 256 }],
                    drainStates: [],
                },
                nodes
            ).catch((cause: unknown) => cause)
            expect(memoryError).toBeInstanceOf(DeploymentFleetAdmissionError)
            expect(memoryError).toMatchObject({
                code: 'allocation_exceeded',
                resource: 'memory',
                requested: 512,
                limit: 256,
                available: 256,
            })
        })

        it('refuses a disabled allocation or an allocation-less node once the ledger is active', async () => {
            const disabledError = await resolveWithAdmission(
                manifestWithAdmission(),
                {
                    allocations: [{ ...enabledAllocation, isEnabled: false }],
                    drainStates: [],
                },
                [admissionNode({ nodeId: 'node-a' })]
            ).catch((cause: unknown) => cause)
            expect(disabledError).toBeInstanceOf(DeploymentFleetAdmissionError)
            expect(disabledError).toMatchObject({
                code: 'allocation_disabled',
                nodeId: 'node-a',
            })

            // An allocation for another node never authorizes this node, and the
            // resolver only returns the node that actually has one.
            await expect(
                resolveWithAdmission(
                    manifestWithAdmission(),
                    {
                        allocations: [
                            {
                                ...enabledAllocation,
                                serverNodeId: 'node-b',
                            },
                        ],
                        drainStates: [],
                    },
                    [
                        admissionNode({ nodeId: 'node-a' }),
                        admissionNode({ nodeId: 'node-b' }),
                    ]
                )
            ).resolves.toEqual(['node-b'])
        })

        it('refuses paused and draining placement targets with typed reasons', async () => {
            const cordonedError = await resolveWithAdmission(
                manifestWithAdmission(),
                {
                    allocations: [],
                    drainStates: [{ nodeId: 'node-a', state: 'paused' }],
                },
                [admissionNode({ nodeId: 'node-a' })]
            ).catch((cause: unknown) => cause)
            expect(cordonedError).toBeInstanceOf(DeploymentFleetAdmissionError)
            expect(cordonedError).toMatchObject({
                code: 'node_cordoned',
                nodeId: 'node-a',
            })

            const drainingError = await resolveWithAdmission(
                manifestWithAdmission(),
                { allocations: [], drainStates: [] },
                [admissionNode({ nodeId: 'node-a', status: 'draining' })]
            ).catch((cause: unknown) => cause)
            expect(drainingError).toBeInstanceOf(DeploymentFleetAdmissionError)
            expect(drainingError).toMatchObject({
                code: 'node_draining',
                nodeId: 'node-a',
            })
        })

        it('refuses a missing node ceiling with a dependency_missing typed error', async () => {
            const error = await resolveWithAdmission(
                manifestWithAdmission(),
                {
                    allocations: [enabledAllocation],
                    drainStates: [],
                },
                [
                    admissionNode({
                        nodeId: 'node-a',
                        maxCpuMillicores: null,
                    }),
                ]
            ).catch((cause: unknown) => cause)
            expect(error).toBeInstanceOf(
                DeploymentFleetAdmissionDependencyError
            )
            expect(error).toMatchObject({
                kind: 'dependency_missing',
                code: 'node_capacity_unknown',
                nodeId: 'node-a',
                dependency: 'cluster_nodes.maxCpuMillicores',
            })
        })

        it('refuses a deployment above the project quota policy with quota_exceeded', async () => {
            const error = await resolveWithAdmission(
                manifestWithAdmission({ cpuShares: 1 }),
                {
                    allocations: [enabledAllocation],
                    drainStates: [],
                    quota: {
                        settings: { maxCpuLimit: '0.5' },
                        usage: { services: 0 },
                    },
                },
                [admissionNode({ nodeId: 'node-a' })]
            ).catch((cause: unknown) => cause)
            expect(error).toBeInstanceOf(DeploymentFleetAdmissionError)
            expect(error).toMatchObject({
                code: 'quota_exceeded',
                resource: 'cpu',
                requested: 1000,
                limit: 500,
            })
        })

        it('keeps legacy placement when the cluster has no allocation rows', async () => {
            await expect(
                resolveWithAdmission(
                    manifestWithAdmission({ cpuShares: 99 }),
                    {
                        allocations: [],
                        drainStates: [],
                    },
                    [
                        admissionNode({
                            nodeId: 'node-a',
                            maxCpuMillicores: null,
                            maxMemoryMb: null,
                        }),
                        admissionNode({ nodeId: 'node-c' }),
                    ]
                )
            ).resolves.toEqual(['node-a', 'node-c'])
        })
    })
})
