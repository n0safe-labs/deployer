import { describe, expect, it } from 'vitest'

import {
    deriveAttentionItems,
    NODE_SILENCE_MS,
    type AttentionSources,
} from './derive-attention-items'

const NOW = Date.parse('2026-11-17T10:00:00.000Z')

const sources = (
    overrides: Partial<AttentionSources> = {}
): AttentionSources => ({
    approvals: [],
    admissions: [],
    services: [],
    nodes: [],
    deployments: [],
    ingress: null,
    ...overrides,
})

describe('deriveAttentionItems', () => {
    it('links an approval to the inbox decision sheet, not a dead legacy route', () => {
        const [row] = deriveAttentionItems(
            sources({
                approvals: [
                    {
                        id: 'appr-1',
                        permission: 'deployment:trigger',
                        requesterName: 'Ada',
                        approvals: 0,
                        requiredApprovals: 2,
                        createdAt: new Date('2026-11-17T09:50:00.000Z'),
                        expiresAt: new Date('2026-11-17T11:00:00.000Z'),
                    },
                ],
            }),
            () => 'gen',
            NOW
        )

        expect(row?.href).toBe('/inbox?approval=appr-1')
    })

    it('keys a silent node by its last evidence, so a new outage is a new row', () => {
        const first = deriveAttentionItems(
            sources({
                nodes: [
                    {
                        nodeId: 'n1',
                        displayName: 'Node 1',
                        status: 'active',
                        lastSeenAt: '2026-11-17T08:00:00.000Z',
                    },
                ],
            }),
            () => 'gen',
            NOW
        )[0]
        const second = deriveAttentionItems(
            sources({
                nodes: [
                    {
                        nodeId: 'n1',
                        displayName: 'Node 1',
                        status: 'active',
                        lastSeenAt: '2026-11-17T09:00:00.000Z',
                    },
                ],
            }),
            () => 'gen',
            NOW
        )[0]

        expect(first?.fingerprint).toContain('2026-11-17T08:00:00.000Z')
        expect(second?.fingerprint).toContain('2026-11-17T09:00:00.000Z')
        expect(first?.fingerprint).not.toBe(second?.fingerprint)
        expect(first?.createdAt).toBe(
            new Date(
                Date.parse('2026-11-17T08:00:00.000Z') + NODE_SILENCE_MS
            ).toISOString()
        )
    })

    it('includes the observed generation in an edge fingerprint', () => {
        const edge = (health: string): AttentionSources => ({
            ...sources(),
            ingress: {
                edge: {
                    active: {
                        providerId: 'edge-1',
                        status: {
                            provisioned: true,
                            health,
                            detail: null,
                        },
                    },
                },
                mesh: {
                    available: false,
                    interfaceUp: false,
                    lastError: null,
                    doors: [],
                },
            },
        })

        const first = deriveAttentionItems(edge('down'), () => 'gen-1', NOW)[0]
        const again = deriveAttentionItems(edge('down'), () => 'gen-1', NOW)[0]
        const next = deriveAttentionItems(edge('down'), () => 'gen-2', NOW)[0]

        expect(first?.fingerprint).toBe('edge:edge-1:down:true@gen-1')
        expect(again?.fingerprint).toBe(first?.fingerprint)
        expect(next?.fingerprint).toBe('edge:edge-1:down:true@gen-2')
        expect(first?.createdAt).toBe('gen-1')
    })

    it('includes the observed generation in a mesh-door fingerprint', () => {
        const mesh = (generation: string) =>
            deriveAttentionItems(
                {
                    ...sources(),
                    ingress: {
                        edge: { active: null },
                        mesh: {
                            available: true,
                            interfaceUp: true,
                            lastError: null,
                            doors: [
                                {
                                    container: 'door-a',
                                    state: 'failed',
                                    detail: 'exited',
                                },
                            ],
                        },
                    },
                },
                () => generation,
                NOW
            )[0]

        expect(mesh('gen-1')?.fingerprint).toBe('mesh:door:door-a:failed@gen-1')
        expect(mesh('gen-2')?.fingerprint).toBe('mesh:door:door-a:failed@gen-2')
    })
})
