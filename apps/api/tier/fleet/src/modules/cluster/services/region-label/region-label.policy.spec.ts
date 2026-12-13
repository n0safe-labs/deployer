import { describe, expect, it } from 'vitest'

import type { DockerodeNodeSummary } from '@deployer/contracts-entities'

import { planRegionLabels } from './region-label.policy'

function node(input: {
    id: string
    addr?: string
    hostname?: string
    labels?: Record<string, string>
}): DockerodeNodeSummary {
    return {
        ID: input.id,
        Version: { Index: 1 },
        CreatedAt: '',
        UpdatedAt: '',
        Spec: {
            Name: input.hostname ?? input.id,
            Labels: input.labels ?? {},
            Role: 'worker',
            Availability: 'active',
        },
        Description: { Hostname: input.hostname ?? input.id },
        Status: {
            State: 'ready',
            ...(input.addr === undefined ? {} : { Addr: input.addr }),
        },
        ManagerStatus: null,
    }
}

function server(input: {
    id: string
    name?: string
    region?: string
    ipv4?: string | null
    status?: string
    destroyedAt?: Date | null
}) {
    return {
        id: input.id,
        name: input.name ?? input.id,
        region: input.region ?? 'eu-1',
        ipv4: input.ipv4 === undefined ? '10.0.0.1' : input.ipv4,
        status: input.status ?? 'running',
        destroyedAt: input.destroyedAt ?? null,
    }
}

describe('planRegionLabels', () => {
    it('patches a node with no region', () => {
        expect(
            planRegionLabels({
                nodes: [node({ id: 'n1', addr: '10.0.0.1' })],
                servers: [server({ id: 's1', ipv4: '10.0.0.1' })],
            })
        ).toEqual({
            patches: [{ nodeId: 'n1', region: 'eu-1', currentRegion: '' }],
            skipped: [],
            conflicts: [],
        })
    })

    it('leaves a node whose region already matches', () => {
        expect(
            planRegionLabels({
                nodes: [
                    node({
                        id: 'n1',
                        addr: '10.0.0.1',
                        labels: { 'deployer.region': 'eu-1' },
                    }),
                ],
                servers: [server({ id: 's1', ipv4: '10.0.0.1' })],
            })
        ).toEqual({ patches: [], skipped: [], conflicts: [] })
    })

    it('reports a different operator-set region as a conflict and never patches it', () => {
        const plan = planRegionLabels({
            nodes: [
                node({
                    id: 'n1',
                    addr: '10.0.0.1',
                    labels: { 'deployer.region': 'us-1' },
                }),
            ],
            servers: [server({ id: 's1', ipv4: '10.0.0.1', region: 'eu-1' })],
        })
        expect(plan.patches).toEqual([])
        expect(plan.conflicts).toEqual([
            {
                serverId: 's1',
                nodeId: 'n1',
                region: 'eu-1',
                currentRegion: 'us-1',
                reason: "Node n1 already has region 'us-1'; the cloud server is in 'eu-1'. Operator-set labels are never overwritten.",
            },
        ])
    })

    it('matches by the server id label before the address', () => {
        expect(
            planRegionLabels({
                nodes: [
                    node({
                        id: 'n1',
                        addr: '10.0.0.9',
                        labels: { 'deployer.cloud.server.id': 's1' },
                    }),
                ],
                servers: [server({ id: 's1', ipv4: '10.0.0.1' })],
            }).patches
        ).toEqual([{ nodeId: 'n1', region: 'eu-1', currentRegion: '' }])
    })

    it('falls back to the hostname when no node advertises the address', () => {
        expect(
            planRegionLabels({
                nodes: [
                    node({
                        id: 'n1',
                        addr: '10.0.0.9',
                        hostname: 'Fleet-Node-1',
                    }),
                ],
                servers: [
                    server({
                        id: 's1',
                        name: 'fleet-node-1',
                        ipv4: '10.0.0.1',
                    }),
                ],
            }).patches
        ).toEqual([{ nodeId: 'n1', region: 'eu-1', currentRegion: '' }])
    })

    it('skips a server with no match instead of guessing', () => {
        const plan = planRegionLabels({
            nodes: [node({ id: 'n1', addr: '10.0.0.1' })],
            servers: [server({ id: 's1', ipv4: '10.0.0.2' })],
        })
        expect(plan.patches).toEqual([])
        expect(plan.skipped).toEqual([
            {
                serverId: 's1',
                nodeId: null,
                reason: 'no-matching-node',
                detail: 'No swarm node advertises 10.0.0.2 or has hostname s1.',
            },
        ])
    })

    it('skips an ambiguous address match', () => {
        const plan = planRegionLabels({
            nodes: [
                node({ id: 'n1', addr: '10.0.0.1' }),
                node({ id: 'n2', addr: '10.0.0.1' }),
            ],
            servers: [server({ id: 's1', ipv4: '10.0.0.1' })],
        })
        expect(plan.patches).toEqual([])
        expect(plan.skipped[0]).toMatchObject({
            reason: 'ambiguous-node',
        })
    })

    it('ignores destroyed servers and blank regions', () => {
        const plan = planRegionLabels({
            nodes: [
                node({ id: 'n1', addr: '10.0.0.1' }),
                node({ id: 'n2', addr: '10.0.0.2' }),
            ],
            servers: [
                server({
                    id: 's1',
                    ipv4: '10.0.0.1',
                    status: 'destroyed',
                }),
                server({ id: 's2', ipv4: '10.0.0.2', region: '' }),
            ],
        })
        expect(plan.patches).toEqual([])
        expect(plan.skipped).toEqual([
            {
                serverId: 's2',
                nodeId: null,
                reason: 'missing-region',
                detail: 'Cloud server s2 has no region; nothing is inferred.',
            },
        ])
    })
})
