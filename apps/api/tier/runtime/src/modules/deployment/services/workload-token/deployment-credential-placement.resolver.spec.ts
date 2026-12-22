import { describe, expect, it, vi } from 'vitest'

import { WorkloadCredentialTargetError } from './workload-credential-lifecycle.errors'
import {
    extractPersistedPlacement,
    parsePlacementConstraint,
    resolveDeploymentCredentialPlacement,
    type PlacementClusterNode,
} from './deployment-credential-placement.resolver'
import { WorkloadCredentialSyncError } from './workload-token.errors'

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
            loadManifest: async () => manifest,
            loadNodes: async () => nodes,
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
            loadManifest: async () => {
                throw new Error('manifest database down')
            },
            loadNodes: async () => inventory,
        }).catch((cause: unknown) => cause)
        expect(manifestFailure).toBeInstanceOf(WorkloadCredentialSyncError)
        expect((manifestFailure as Error).message).toContain('dep-1')

        const inventoryFailure = await resolveDeploymentCredentialPlacement({
            deploymentId: 'dep-1',
            loadManifest: async () =>
                manifestWithPlacement({
                    constraints: ['node.labels.zone == eu-west'],
                }),
            loadNodes: async () => {
                throw new Error('cluster inventory down')
            },
        }).catch((cause: unknown) => cause)
        expect(inventoryFailure).toBeInstanceOf(WorkloadCredentialSyncError)
        expect((inventoryFailure as Error).message).toContain('dep-1')

        const loader = vi.fn()
        expect(loader).not.toHaveBeenCalled()
    })
})
