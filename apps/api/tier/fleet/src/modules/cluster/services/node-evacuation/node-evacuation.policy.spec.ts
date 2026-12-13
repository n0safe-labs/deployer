import { describe, expect, it } from 'vitest'

import type {
    DockerodeNodeSummary,
    DockerodeServiceSummary,
} from '@deployer/contracts-entities'

import {
    classifyNodeHealth,
    decideServiceEvacuation,
    hasSchedulableTarget,
    isPinnedToNode,
    toEvacuationNode,
    toMissingEvacuationNode,
    toServicePlacementView,
} from './node-evacuation.policy'

function node(
    overrides: {
        id?: string
        hostname?: string
        state?: string
        availability?: string
        reachability?: string | null
        labels?: Record<string, string>
    } = {}
): DockerodeNodeSummary {
    return {
        ID: overrides.id ?? 'n1',
        Version: { Index: 1 },
        CreatedAt: '',
        UpdatedAt: '',
        Spec: {
            Name: overrides.hostname ?? 'node-one',
            Labels: overrides.labels ?? {},
            Role: 'worker',
            Availability: overrides.availability ?? 'active',
        },
        Description: { Hostname: overrides.hostname ?? 'node-one' },
        Status: { State: overrides.state ?? 'ready' },
        ManagerStatus:
            overrides.reachability === undefined
                ? null
                : {
                      Reachability: overrides.reachability ?? undefined,
                      Leader: false,
                  },
    }
}

function service(
    spec: {
        name?: string
        labels?: Record<string, string>
        mounts?: readonly {
            Type?: string
            Source?: string
            Target?: string
        }[]
        constraints?: readonly string[]
        global?: boolean
        replicas?: number
    } = {}
): DockerodeServiceSummary {
    return {
        ID: 's1',
        Version: { Index: 2 },
        Spec: {
            Name: spec.name ?? 'app',
            Labels: spec.labels ?? {
                'deployer.managed': 'true',
                'deployer.managed_reason': 'deployment_execution',
                'deployer.deployment_id': 'd1',
                'deployer.service_id': 'svc-1',
            },
            Mode:
                spec.global === true
                    ? { Global: {} }
                    : { Replicated: { Replicas: spec.replicas ?? 1 } },
            TaskTemplate: {
                ForceUpdate: 0,
                ContainerSpec: {
                    Image: 'app:1',
                    ...(spec.mounts === undefined
                        ? {}
                        : { Mounts: spec.mounts }),
                },
                Placement:
                    spec.constraints === undefined
                        ? {}
                        : { Constraints: [...spec.constraints] },
            },
            UpdateConfig: { Parallelism: 1, Order: 'start-first' },
        },
    } as unknown as DockerodeServiceSummary
}

const badNode = toEvacuationNode(
    node({ id: 'bad', hostname: 'bad-one', state: 'down' })
)
const goodNode = toEvacuationNode(
    node({ id: 'good', hostname: 'good-one', labels: { zone: 'b' } })
)
const nodes = [badNode, goodNode]

describe('classifyNodeHealth', () => {
    it('treats a ready active node as healthy', () => {
        expect(classifyNodeHealth(node())).toBe('healthy')
    })

    it('treats a down node as unhealthy', () => {
        expect(classifyNodeHealth(node({ state: 'down' }))).toBe('unhealthy')
    })

    it('treats an unreachable manager as unhealthy even when its own daemon says ready', () => {
        expect(
            classifyNodeHealth(
                node({ state: 'ready', reachability: 'unreachable' })
            )
        ).toBe('unhealthy')
    })

    it('treats an unknown manager reachability as unhealthy', () => {
        expect(
            classifyNodeHealth(
                node({ state: 'ready', reachability: 'unknown' })
            )
        ).toBe('unhealthy')
    })

    it('keeps an operator drain/pause out of the outage path', () => {
        expect(classifyNodeHealth(node({ availability: 'drain' }))).toBe(
            'draining'
        )
        expect(classifyNodeHealth(node({ availability: 'pause' }))).toBe(
            'paused'
        )
    })
})

describe('hasSchedulableTarget', () => {
    it('requires another healthy node', () => {
        expect(hasSchedulableTarget(badNode, nodes)).toBe(true)
        expect(hasSchedulableTarget(badNode, [badNode])).toBe(false)
    })
})

describe('decideServiceEvacuation', () => {
    it('allows a stateless platform deployment', () => {
        expect(
            decideServiceEvacuation(
                toServicePlacementView(service()),
                badNode,
                nodes
            )
        ).toEqual({ safe: true })
    })

    it('refuses a service with a volume mount', () => {
        const decision = decideServiceEvacuation(
            toServicePlacementView(
                service({
                    mounts: [
                        {
                            Type: 'volume',
                            Source: 'app-data',
                            Target: '/data',
                        },
                    ],
                })
            ),
            badNode,
            nodes
        )
        expect(decision).toMatchObject({
            safe: false,
            reason: 'stateful-volume',
        })
    })

    it('allows a tmpfs mount, which dies with the task', () => {
        const decision = decideServiceEvacuation(
            toServicePlacementView(
                service({
                    mounts: [
                        {
                            Type: 'tmpfs',
                            Target: '/tmp',
                        },
                    ],
                })
            ),
            badNode,
            nodes
        )
        expect(decision).toEqual({ safe: true })
    })

    it('refuses a managed database even without a visible mount', () => {
        const decision = decideServiceEvacuation(
            toServicePlacementView(
                service({
                    labels: {
                        'deployer.managed_kind': 'database',
                    },
                })
            ),
            badNode,
            nodes
        )
        expect(decision).toMatchObject({
            safe: false,
            reason: 'managed-database',
        })
    })

    it('refuses a platform service', () => {
        const decision = decideServiceEvacuation(
            toServicePlacementView(
                service({
                    name: 'deployer-traefik',
                    labels: {
                        'deployer.platform': 'true',
                        'deployer.managed': 'true',
                    },
                })
            ),
            badNode,
            nodes
        )
        expect(decision).toMatchObject({
            safe: false,
            reason: 'platform-service',
        })
    })

    it('refuses a global service', () => {
        const decision = decideServiceEvacuation(
            toServicePlacementView(service({ global: true })),
            badNode,
            nodes
        )
        expect(decision).toMatchObject({
            safe: false,
            reason: 'global-service',
        })
    })

    it('refuses a service pinned to the bad node by id', () => {
        const decision = decideServiceEvacuation(
            toServicePlacementView(
                service({ constraints: ['node.id == bad'] })
            ),
            badNode,
            nodes
        )
        expect(decision).toMatchObject({
            safe: false,
            reason: 'pinned-to-node',
        })
    })

    it('refuses a service pinned by a label only the bad node carries', () => {
        const pinned = toEvacuationNode(
            node({
                id: 'bad',
                hostname: 'bad-one',
                state: 'down',
                labels: { 'deployer.region': 'eu' },
            })
        )
        const decision = decideServiceEvacuation(
            toServicePlacementView(
                service({
                    constraints: ['node.labels.deployer.region == eu'],
                })
            ),
            pinned,
            [pinned, goodNode]
        )
        expect(decision).toMatchObject({
            safe: false,
            reason: 'pinned-to-node',
        })
    })

    it('allows a generic label constraint that another node also satisfies', () => {
        const labelled = [
            { ...badNode, labels: { 'deployer.region': 'eu' } },
            {
                ...goodNode,
                labels: { 'deployer.region': 'eu' },
            },
        ]
        const decision = decideServiceEvacuation(
            toServicePlacementView(
                service({
                    constraints: ['node.labels.deployer.region == eu'],
                })
            ),
            labelled[0]!,
            labelled
        )
        expect(decision).toEqual({ safe: true })
    })

    it('refuses a manager-only constraint when no other manager can take it', () => {
        const manager = {
            ...badNode,
            role: 'manager' as const,
        }
        const worker = {
            ...goodNode,
            role: 'worker' as const,
        }
        const decision = decideServiceEvacuation(
            toServicePlacementView(
                service({ constraints: ['node.role == manager'] })
            ),
            manager,
            [manager, worker]
        )
        expect(decision).toMatchObject({
            safe: false,
            reason: 'pinned-to-node',
        })
    })

    it('allows a role constraint that another node can satisfy', () => {
        const decision = decideServiceEvacuation(
            toServicePlacementView(
                service({ constraints: ['node.role == worker'] })
            ),
            badNode,
            nodes
        )
        expect(decision).toEqual({ safe: true })
    })

    it('refuses a service that is not a platform deployment', () => {
        const decision = decideServiceEvacuation(
            toServicePlacementView(
                service({
                    labels: { 'deployer.managed': 'true' },
                })
            ),
            badNode,
            nodes
        )
        expect(decision).toMatchObject({
            safe: false,
            reason: 'not-platform-managed',
        })
    })
})

describe('isPinnedToNode', () => {
    it('only treats == as a pin', () => {
        expect(
            isPinnedToNode(
                toServicePlacementView(
                    service({ constraints: ['node.id != bad'] })
                ),
                badNode,
                nodes
            )
        ).toBe(false)
    })

    it('matches hostnames case-insensitively', () => {
        expect(
            isPinnedToNode(
                toServicePlacementView(
                    service({ constraints: ['node.hostname == BAD-ONE'] })
                ),
                badNode,
                nodes
            )
        ).toBe(true)
    })
})

describe('missing inventory nodes', () => {
    it('turns an inventory down row into an unhealthy observation', () => {
        const missing = toMissingEvacuationNode({
            nodeId: 'gone',
            hostname: 'gone-one',
            availability: 'active',
            labels: {},
            lastSeenAt: '2026-01-01T00:00:00.000Z',
        })
        expect(missing).toMatchObject({
            nodeId: 'gone',
            health: 'unhealthy',
            missing: true,
        })
    })
})
