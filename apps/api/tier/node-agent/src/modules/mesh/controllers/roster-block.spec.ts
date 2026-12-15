import '@orpc/effect/extensions/effect'

import { Effect } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { effectContext } from '@deployer/nest-effect/testing'
import type { MeshRosterView } from '@deployer/node-agent-contracts'
import { callProcedure } from '@deployer/orpc-utils/testing'

import { nodeAgentLog } from '@/observability/log'

import { AgentStore } from '../../../local/agent-store/agent-store'
import { MeshDirectory } from '../services/directory/directory.service'
import { NodeAgents } from '../services/node-agents/node-agents.service'
import { RosterGossip } from '../services/roster-gossip/roster-gossip.service'
import {
    meshFixture,
    replicaRecord,
    LEASE_SECRET,
} from '../testing/mesh.fixtures'

import { RosterController } from './roster.controller'

import type { ClientContext, ClientLink } from '@orpc/client'

type Link = ClientLink<ClientContext>

/** A peer that never answers: the rotation broadcast logs it and moves on. */
const unreachable: Link = {
    call: () => Promise.reject(new Error('unreachable')),
}

const contextFor = (mesh: ReturnType<typeof meshFixture>) => ({
    ...effectContext(mesh.context),
    nodeDoor: true,
})

const putSetting = (
    mesh: ReturnType<typeof meshFixture>,
    key: string,
    value: string
) =>
    mesh.run(
        Effect.flatMap(AgentStore, (store) =>
            store.putSetting(key, value, 1_000)
        )
    )

const readSetting = (mesh: ReturnType<typeof meshFixture>, key: string) =>
    mesh.run(Effect.flatMap(AgentStore, (store) => store.setting(key)))

const blocked = (mesh: ReturnType<typeof meshFixture>) =>
    mesh.run(Effect.flatMap(AgentStore, (store) => store.blockedNodes()))

/** An empty view from one node, so a test can gossip one block entry into another agent. */
const viewOf = (
    from: string,
    blocks: readonly {
        nodeId: string
        blocked: boolean
        updatedAt: number
        by: string
        approvedBy: string[]
    }[]
): MeshRosterView => ({
    from: {
        nodeId: from,
        address: `ws://${from.toLowerCase()}`,
        overlay: null,
        labels: {},
        signingKey: '',
        freshLinks: [],
    },
    replicas: [],
    agents: [],
    settings: [],
    credentialEpoch: 0,
    blocks: [...blocks],
    joinTokenRejections: [],
})

afterEach(() => {
    vi.restoreAllMocks()
})

describe('RosterController block (NET-007, NET-010)', () => {
    it('drains this node’s copies of the revoked node’s secrets and rotates the credential', async () => {
        vi.spyOn(nodeAgentLog, 'warn').mockImplementation(() => undefined)
        const mesh = meshFixture({
            nodeId: 'A',
            nodes: { B: unreachable, target: unreachable },
        })
        await putSetting(mesh, 'node.doors', '{"v":1}')
        await putSetting(mesh, 'edge.cloudflare-tunnel', '{"token":"t"}')
        await putSetting(mesh, 'secret.db-password', 'hunter2')
        const epochBefore = mesh.credential.epoch()

        const procedures = new RosterController()
        const result = await callProcedure<{ blocked: string[] }>(
            procedures.block(),
            { nodeId: 'target' },
            contextFor(mesh)
        )

        expect(result.blocked).toEqual(['target'])
        expect(await blocked(mesh)).toEqual(['target'])
        // A credential-bearing setting is gone; a cluster fact the node still needs is not.
        expect(
            await readSetting(mesh, 'edge.cloudflare-tunnel')
        ).toBeUndefined()
        expect(await readSetting(mesh, 'secret.db-password')).toBeUndefined()
        expect(await readSetting(mesh, 'node.doors')).toBe('{"v":1}')
        expect(
            (
                await mesh.run(
                    Effect.flatMap(NodeAgents, (agents) => agents.known())
                )
            ).map((agent) => agent.nodeId)
        ).toEqual(['B'])
        // The revoked node keeps the old credential, so it must stop opening connections: a new secret is in force and the
        // old one survives only inside the rotation grace window.
        expect(mesh.credential.epoch()).toBeGreaterThan(epochBefore)
        expect(mesh.credential.current()).not.toBe(LEASE_SECRET)
        expect(mesh.credential.verify(LEASE_SECRET)).toBe(true)
    })

    it('answers the blocked node with only its own block entry, and absorbs nothing from it', async () => {
        vi.spyOn(nodeAgentLog, 'warn').mockImplementation(() => undefined)
        const mesh = meshFixture({
            nodeId: 'A',
            nodes: { target: unreachable },
        })
        await mesh.seed(
            replicaRecord({ replicaId: 'runtime-target', nodeId: 'target' })
        )

        const procedures = new RosterController()
        await callProcedure(
            procedures.block(),
            { nodeId: 'target' },
            contextFor(mesh)
        )

        const view: MeshRosterView = {
            from: {
                nodeId: 'target',
                address: 'ws://target',
                overlay: null,
                labels: {},
                signingKey: '',
                freshLinks: [],
            },
            replicas: [
                {
                    ...replicaRecord({
                        replicaId: 'runtime-new',
                        nodeId: 'target',
                    }),
                    keys: [],
                },
            ],
            agents: [],
            settings: [
                {
                    key: 'node.doors',
                    value: '{"v":9}',
                    updatedAt: 9_000,
                    counter: 0,
                    revision: 0,
                    writer: '',
                    signature: '',
                },
            ],
            credentialEpoch: 0,
            blocks: [],
            joinTokenRejections: [],
        }

        const answered = await mesh.run(new RosterGossip.live().exchange(view))

        expect(
            (await mesh.run(new MeshDirectory.live().snapshot())).map(
                (record) => record.replicaId
            )
        ).toEqual(['runtime-target'])
        expect(await readSetting(mesh, 'node.doors')).toBeUndefined()
        // F-11: the blocked member gets no roster, no replica and no setting — only the entry that says it is blocked.
        expect(answered.from.nodeId).toBe('A')
        expect(answered.agents).toEqual([])
        expect(answered.replicas).toEqual([])
        expect(answered.settings).toEqual([])
        expect(answered.blocks.map((entry) => entry.nodeId)).toEqual(['target'])
    })

    it('lifts the block on unblock, and is idempotent', async () => {
        vi.spyOn(nodeAgentLog, 'warn').mockImplementation(() => undefined)
        const mesh = meshFixture({
            nodeId: 'A',
            nodes: { target: unreachable },
        })
        const procedures = new RosterController()

        await callProcedure(
            procedures.block(),
            { nodeId: 'target' },
            contextFor(mesh)
        )
        const lifted = await callProcedure<{ blocked: string[] }>(
            procedures.unblock(),
            { nodeId: 'target' },
            contextFor(mesh)
        )
        const again = await callProcedure<{ blocked: string[] }>(
            procedures.unblock(),
            { nodeId: 'target' },
            contextFor(mesh)
        )

        expect(lifted.blocked).toEqual([])
        expect(again.blocked).toEqual([])
        expect(await blocked(mesh)).toEqual([])
    })

    it('propagates a block to a peer, and lifts it with the newer tombstone', async () => {
        const b = meshFixture({ nodeId: 'B' })
        await b.run(
            Effect.flatMap(NodeAgents, (agents) =>
                agents.know({
                    nodeId: 'target',
                    address: 'ws://target',
                    overlay: null,
                    labels: {},
                    signingKey: '',
                    freshLinks: [],
                })
            )
        )

        await b.run(
            new RosterGossip.live().exchange(
                viewOf('A', [
                    {
                        nodeId: 'target',
                        blocked: true,
                        updatedAt: 5_000,
                        by: 'A',
                        approvedBy: ['A'],
                    },
                ])
            )
        )

        expect(await blocked(b)).toEqual(['target'])
        // The blocked member is forgotten; the sender of the block stays known (only A answered).
        expect(
            (
                await b.run(
                    Effect.flatMap(NodeAgents, (agents) => agents.known())
                )
            ).map((agent) => agent.nodeId)
        ).toEqual(['A'])

        await b.run(
            new RosterGossip.live().exchange(
                viewOf('A', [
                    {
                        nodeId: 'target',
                        blocked: false,
                        updatedAt: 6_000,
                        by: 'A',
                        approvedBy: ['A'],
                    },
                ])
            )
        )

        expect(await blocked(b)).toEqual([])
    })
})
