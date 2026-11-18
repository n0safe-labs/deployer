import { describe, expect, it } from 'vitest'

import {
    MESH_HANDSHAKE_STALE_MS,
    planMeshHealth,
    type MeshLinkHealth,
    type MeshLinkMember,
} from './mesh-health-plan'

const NOW = new Date('2026-11-18T10:00:00.000Z')

const member = (
    overrides: Partial<MeshLinkMember> = {}
): MeshLinkMember =>
    ({
        memberId: 'member-b',
        name: 'member-b',
        kind: 'node',
        address: '10.0.0.2',
        state: 'active',
        self: false,
        labels: { 'deployer.node-id': 'node-b' },
        endpoints: [],
        link: {
            path: 'direct',
            endpoint: '1.2.3.4:51820',
            latestHandshakeAt: new Date(NOW.getTime() - 30_000).toISOString(),
        },
        ...overrides,
    }) as MeshLinkMember

const plan = (
    previous: ReadonlyMap<string, MeshLinkHealth>,
    members: readonly MeshLinkMember[],
    extra: Partial<Parameters<typeof planMeshHealth>[0]> = {}
) =>
    planMeshHealth({
        previous,
        available: true,
        interfaceUp: true,
        members,
        now: NOW,
        ...extra,
    })

describe('planMeshHealth', () => {
    it('treats the first observation as a baseline, not an incident', () => {
        const result = plan(new Map(), [member()])

        expect(result.transitions).toEqual([])
        expect(result.next.get('member-b')).toBe('fresh')
    })

    it('fires one mesh.link.down when a fresh link loses its handshake', () => {
        const result = plan(new Map([['member-b', 'fresh']]), [
            member({
                link: {
                    path: 'passive',
                    endpoint: null,
                    latestHandshakeAt: null,
                },
            }),
        ])

        expect(result.transitions).toEqual([
            {
                memberId: 'member-b',
                nodeId: 'node-b',
                name: 'member-b',
                eventType: 'mesh.link.down',
                health: 'down',
                latestHandshakeAt: null,
            },
        ])
        expect(result.next.get('member-b')).toBe('down')
    })

    it('fires mesh.handshake.stale once the handshake is older than the window', () => {
        const result = plan(new Map([['member-b', 'fresh']]), [
            member({
                link: {
                    path: 'direct',
                    endpoint: '1.2.3.4:51820',
                    latestHandshakeAt: new Date(
                        NOW.getTime() - MESH_HANDSHAKE_STALE_MS - 1
                    ).toISOString(),
                },
            }),
        ])

        expect(result.transitions.map(({ eventType }) => eventType)).toEqual([
            'mesh.handshake.stale',
        ])
        expect(result.next.get('member-b')).toBe('stale')
    })

    it('reports a relayed link as relayed, never as a fresh one', () => {
        const result = plan(new Map([['member-b', 'fresh']]), [
            member({
                link: {
                    path: 'relay',
                    endpoint: '10.0.0.9:41234',
                    latestHandshakeAt: NOW.toISOString(),
                },
            }),
        ])

        expect(result.transitions).toEqual([
            {
                memberId: 'member-b',
                nodeId: 'node-b',
                name: 'member-b',
                eventType: 'mesh.link.relayed',
                health: 'relayed',
                latestHandshakeAt: NOW.toISOString(),
            },
        ])
        expect(result.next.get('member-b')).toBe('relayed')
    })

    it('reports a relayed link with no handshake as down, not relayed', () => {
        const result = plan(new Map([['member-b', 'fresh']]), [
            member({
                link: {
                    path: 'relay',
                    endpoint: '10.0.0.9:41234',
                    latestHandshakeAt: null,
                },
            }),
        ])

        expect(result.transitions.map(({ eventType }) => eventType)).toEqual([
            'mesh.link.down',
        ])
    })

    it('resolves a down link with one mesh.link.up when the handshake returns', () => {
        const result = plan(new Map([['member-b', 'down']]), [member()])

        expect(result.transitions).toEqual([
            expect.objectContaining({
                memberId: 'member-b',
                eventType: 'mesh.link.up',
                health: 'fresh',
            }),
        ])
    })

    it('stays silent while the state does not change', () => {
        const result = plan(new Map([['member-b', 'down']]), [
            member({
                link: {
                    path: 'passive',
                    endpoint: null,
                    latestHandshakeAt: null,
                },
            }),
        ])

        expect(result.transitions).toEqual([])
    })

    it('does not fake link failures while the local overlay is down', () => {
        const previous = new Map<string, MeshLinkHealth>([['member-b', 'fresh']])
        const result = plan(
            previous,
            [
                member({
                    link: {
                        path: 'passive',
                        endpoint: null,
                        latestHandshakeAt: null,
                    },
                }),
            ],
            { interfaceUp: false }
        )

        expect(result.transitions).toEqual([])
        // The baseline survives the outage, so recovery is measured against the last real state.
        expect(result.next).toBe(previous)
    })

    it('ignores itself and members that left, and drops a member it no longer sees', () => {
        const result = plan(new Map([['member-b', 'down']]), [
            member({ memberId: 'self', self: true }),
            member({ memberId: 'member-c', state: 'left' }),
        ])

        expect(result.transitions).toEqual([])
        expect(result.next.size).toBe(0)
    })
})
