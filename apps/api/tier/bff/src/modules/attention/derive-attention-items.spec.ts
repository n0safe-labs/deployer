import { describe, expect, it } from 'vitest'

import {
    deriveAttentionItems,
    type AttentionSources,
} from './derive-attention-items'

const FIRST_SEEN = '2026-11-01T00:00:00.000Z'

const sources = (
    overrides: Partial<AttentionSources> = {}
): AttentionSources => ({
    approvals: [],
    admissions: [],
    services: [],
    nodes: [],
    deployments: [],
    ingress: {
        edge: { active: null },
        mesh: {
            available: true,
            interfaceUp: true,
            lastError: null,
            doors: [],
        },
    },
    ...overrides,
})

const firstSeen = () => FIRST_SEEN

describe('deriveAttentionItems', () => {
    it('keeps only the LATEST deployment per service, and only when it failed', () => {
        const items = deriveAttentionItems(
            sources({
                services: [
                    { id: 'svc-a', name: 'api' },
                    { id: 'svc-b', name: 'web' },
                ],
                deployments: [
                    {
                        id: 'd-2',
                        serviceId: 'svc-a',
                        status: 'failed',
                        environment: 'production',
                        createdAt: '2026-11-17T10:00:00.000Z',
                        errorMessage: 'health check failed',
                        containerName: null,
                    },
                    {
                        id: 'd-1',
                        serviceId: 'svc-a',
                        status: 'success',
                        environment: 'production',
                        createdAt: '2026-11-16T10:00:00.000Z',
                        errorMessage: null,
                        containerName: null,
                    },
                    // web recovered in its newest run, so the older failure is not open.
                    {
                        id: 'd-4',
                        serviceId: 'svc-b',
                        status: 'success',
                        environment: 'production',
                        createdAt: '2026-11-17T09:00:00.000Z',
                        errorMessage: null,
                        containerName: null,
                    },
                    {
                        id: 'd-3',
                        serviceId: 'svc-b',
                        status: 'failed',
                        environment: 'production',
                        createdAt: '2026-11-15T09:00:00.000Z',
                        errorMessage: 'build failed',
                        containerName: null,
                    },
                ],
            }),
            firstSeen
        )

        expect(items).toHaveLength(1)
        expect(items[0]).toMatchObject({
            id: 'deployment:svc-a',
            fingerprint: 'deployment:svc-a:failed:d-2',
            severity: 'blocking',
            title: 'api — last deployment failed',
        })
    })

    it('dedupes by fingerprint and sorts blocking before action', () => {
        const items = deriveAttentionItems(
            sources({
                admissions: [
                    {
                        id: 'a-1',
                        requestedCpuMillicores: 2000,
                        requestedMemoryMb: 4096,
                        requestedServerNodeId: 'node-1',
                        createdAt: '2026-11-17T09:00:00.000Z',
                    },
                ],
                approvals: [
                    {
                        id: 'r-1',
                        permission: 'project:delete',
                        requesterName: 'Ada',
                        approvals: 1,
                        requiredApprovals: 2,
                        createdAt: new Date('2026-11-17T10:00:00.000Z'),
                        expiresAt: new Date('2026-11-17T11:00:00.000Z'),
                    },
                ],
                ingress: {
                    edge: {
                        active: {
                            providerId: 'cloudflare',
                            status: {
                                provisioned: true,
                                health: 'degraded',
                                detail: 'tunnel stale',
                            },
                        },
                    },
                    mesh: {
                        available: true,
                        interfaceUp: true,
                        lastError: 'gossip timeout',
                        doors: [],
                    },
                },
            }),
            firstSeen
        )

        // The approval is blocking; admission and the two fleet rows are action.
        expect(items.map((item) => item.severity)).toEqual([
            'blocking',
            'action',
            'action',
            'action',
        ])
        expect(new Set(items.map((item) => item.fingerprint)).size).toBe(
            items.length
        )
        expect(items.find((item) => item.id === 'mesh:error')?.createdAt).toBe(
            FIRST_SEEN
        )
    })
})

describe('deriveAttentionItems — node silence', () => {
    const NOW = Date.parse('2026-11-17T10:00:00.000Z')

    const node = (
        nodeId: string,
        lastSeenAt: string | null,
        status = 'active'
    ) => ({ nodeId, displayName: `${nodeId}.local`, status, lastSeenAt })

    it('admits one row per node silent past five minutes', () => {
        const items = deriveAttentionItems(
            sources({
                nodes: [
                    node('n1', '2026-11-17T09:52:00.000Z'),
                    node('n2', '2026-11-17T09:58:00.000Z'),
                ],
            }),
            firstSeen,
            NOW
        )

        expect(items).toHaveLength(1)
        expect(items[0]).toMatchObject({
            kind: 'node',
            fingerprint: 'node:n1:silent',
            href: '/dashboard/nodes/n1',
            severity: 'action',
        })
        expect(items[0]?.detail).toContain('8 min')
    })

    it('keeps the fingerprint stable across reads, so it is one queue entry', () => {
        const derive = (nowMs: number) =>
            deriveAttentionItems(
                sources({ nodes: [node('n1', '2026-11-17T09:52:00.000Z')] }),
                firstSeen,
                nowMs
            )
        const first = derive(NOW)
        const later = derive(NOW + 30 * 60_000)

        expect(first[0]?.fingerprint).toBe(later[0]?.fingerprint)
        expect(first[0]?.id).toBe('node:n1')
    })

    it('drops the row when the node reports again', () => {
        const items = deriveAttentionItems(
            sources({ nodes: [node('n1', '2026-11-17T09:59:30.000Z')] }),
            firstSeen,
            NOW
        )

        expect(items).toEqual([])
    })

    it('ignores a revoked node and a node that never reported', () => {
        const items = deriveAttentionItems(
            sources({
                nodes: [
                    node('n1', '2026-11-01T00:00:00.000Z', 'revoked'),
                    node('n2', null),
                ],
            }),
            firstSeen,
            NOW
        )

        expect(items).toEqual([])
    })
})
