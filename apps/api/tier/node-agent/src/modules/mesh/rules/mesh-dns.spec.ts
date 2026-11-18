import { describe, expect, it } from 'vitest'

import {
    type MeshDnsMember,
    type MeshDnsSetting,
    lookupMeshDns,
    parseMeshDnsSetting,
    planMeshDns,
} from './mesh-dns'

const member = (
    nodeId: string,
    meshAddress: string | null,
    label?: string
): MeshDnsMember => ({
    nodeId,
    labels: label === undefined ? {} : { 'deployer.node-id': label },
    overlay: meshAddress === null ? null : { meshAddress },
})

const setting = (
    overrides: Partial<MeshDnsSetting> = {}
): MeshDnsSetting => ({
    memberDomain: 'mesh',
    domains: ['deployer.internal', 'apps.example.com'],
    wildcard: ['10.88.0.9'],
    hosts: [
        { name: 'api.apps.example.com', addresses: ['10.88.0.5'] },
        { name: 'api.deployer.internal', addresses: ['10.88.0.5'] },
    ],
    ...overrides,
})

describe('mesh DNS naming', () => {
    it('names a member after the platform id it publishes, deterministically and sorted', () => {
        const plan = planMeshDns(
            [
                member('agent-2', '10.88.0.3', 'edge-b'),
                member('agent-1', '10.88.0.2', 'edge-a'),
            ],
            setting()
        )

        expect(
            plan.records.filter((record) => record.kind === 'member')
        ).toEqual([
            {
                name: 'agent-1.mesh',
                kind: 'member',
                addresses: ['10.88.0.2'],
                nodeId: 'agent-1',
            },
            {
                name: 'agent-2.mesh',
                kind: 'member',
                addresses: ['10.88.0.3'],
                nodeId: 'agent-2',
            },
            {
                name: 'edge-a.mesh',
                kind: 'member',
                addresses: ['10.88.0.2'],
                nodeId: 'agent-1',
            },
            {
                name: 'edge-b.mesh',
                kind: 'member',
                addresses: ['10.88.0.3'],
                nodeId: 'agent-2',
            },
        ])
    })

    it('gives the bare name to the lowest node id and a stable suffix to the other claimant, whatever the order', () => {
        const members = [
            member('node-b', '10.88.0.4', 'edge'),
            member('node-a', '10.88.0.1', 'edge'),
        ]
        const forward = planMeshDns(members, setting())
        const reversed = planMeshDns([...members].reverse(), setting())

        expect(forward.records).toEqual(reversed.records)
        expect(lookupMeshDns(forward, 'edge.mesh')).toMatchObject({
            status: 'answer',
            addresses: ['10.88.0.1'],
            nodeId: 'node-a',
        })
        const loser = forward.records.find(
            (record) =>
                record.kind === 'member' &&
                record.nodeId === 'node-b' &&
                record.name !== 'node-b.mesh'
        )
        expect(loser?.name).toMatch(/^edge-[0-9a-f]{6}\.mesh$/)
    })

    it('leaves out a member with no overlay address: a name that resolves to nothing is not published', () => {
        const plan = planMeshDns([member('node-a', null)], setting())

        expect(
            plan.records.filter((record) => record.kind === 'member')
        ).toEqual([])
        expect(lookupMeshDns(plan, 'node-a.mesh').status).toBe('nxdomain')
    })

    it("never lets one member's node id take another member's label", () => {
        const plan = planMeshDns(
            [
                // `edge` is node-b's label; node-a's id is literally `edge`, so its alias would be the same name.
                member('edge', '10.88.0.1', 'gateway'),
                member('node-b', '10.88.0.2', 'edge'),
            ],
            setting()
        )

        expect(lookupMeshDns(plan, 'edge.mesh')).toEqual({
            status: 'answer',
            name: 'edge.mesh',
            kind: 'member',
            addresses: ['10.88.0.2'],
            nodeId: 'node-b',
        })
        expect(lookupMeshDns(plan, 'gateway.mesh')).toMatchObject({
            status: 'answer',
            addresses: ['10.88.0.1'],
        })
    })
})

describe('mesh DNS split horizon', () => {
    it('answers a public lane name with the mesh door, never with the public record', () => {
        const plan = planMeshDns([], setting())

        expect(lookupMeshDns(plan, 'api.apps.example.com')).toEqual({
            status: 'answer',
            name: 'api.apps.example.com',
            kind: 'host',
            addresses: ['10.88.0.5'],
            nodeId: null,
        })
    })

    it('answers an unlisted lane name from the wildcard door records, in a stable order', () => {
        const plan = planMeshDns(
            [],
            setting({ wildcard: ['10.88.0.9', '10.88.0.3', '10.88.0.9'] })
        )

        expect(lookupMeshDns(plan, 'SHOP.Apps.Example.COM.')).toMatchObject({
            status: 'answer',
            kind: 'wildcard',
            addresses: ['10.88.0.3', '10.88.0.9'],
        })
    })

    it('refuses a name outside every mesh domain instead of forwarding it to public DNS', () => {
        const plan = planMeshDns([], setting())

        expect(lookupMeshDns(plan, 'api.example.org')).toEqual({
            status: 'refused',
            name: 'api.example.org',
        })
    })
})

describe('mesh DNS missing names', () => {
    it('returns NXDOMAIN for an unknown member or service under the member zone', () => {
        const plan = planMeshDns(
            [member('node-a', '10.88.0.1', 'edge')],
            setting()
        )

        expect(lookupMeshDns(plan, 'billing.mesh')).toEqual({
            status: 'nxdomain',
            name: 'billing.mesh',
        })
    })

    it('returns NXDOMAIN for an unlisted name in a served domain when no wildcard covers it', () => {
        const plan = planMeshDns(
            [],
            setting({ wildcard: [], hosts: [] })
        )

        expect(lookupMeshDns(plan, 'missing.deployer.internal')).toEqual({
            status: 'nxdomain',
            name: 'missing.deployer.internal',
        })
    })
})

describe('mesh DNS setting', () => {
    it('rejects a malformed setting instead of planning half of it', () => {
        expect(
            parseMeshDnsSetting(JSON.stringify({ domains: [], hosts: [] }))
                .error
        ).not.toBeNull()
        expect(parseMeshDnsSetting(undefined)).toEqual({
            setting: null,
            error: null,
        })
    })
})
