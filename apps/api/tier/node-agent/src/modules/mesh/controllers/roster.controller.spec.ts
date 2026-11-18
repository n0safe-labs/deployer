import '@orpc/effect/extensions/effect'

import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'

import { AgentStore } from '../../../local/agent-store'
import { ROSTER_AUTHORITY_SETTING } from '../rules/roster-authority'
import { meshFixture } from '../testing/mesh.fixtures'

import { RosterController } from './roster.controller'

import type { ClientContext, ClientLink } from '@orpc/client'

type Link = ClientLink<ClientContext>

const policy = (capabilities: Record<string, string[]>, quorum = 1) =>
    JSON.stringify({
        version: 1,
        capabilities,
        quorum: { revoke: quorum },
    })

/** The peer that answers the cosign request; everything else (the rotation broadcast) is refused harmlessly. */
const cosigningPeer = (nodeId: string, approve: boolean): Link => ({
    call: (path) =>
        path[1] === 'cosign'
            ? Promise.resolve({
                  approve,
                  nodeId,
                  reason: approve ? null : 'no',
              })
            : Promise.reject(new Error('not a cosign')),
})

const withPolicy = async (
    mesh: ReturnType<typeof meshFixture>,
    value: string
) => {
    await mesh.run(
        Effect.flatMap(AgentStore, (store) =>
            store.putSetting(ROSTER_AUTHORITY_SETTING, value, 1_000)
        )
    )
}

const contextFor = (mesh: ReturnType<typeof meshFixture>) => ({
    ...effectContext(mesh.context),
    nodeDoor: true,
})

describe('RosterController authority (IDEA-004)', () => {
    it('refuses a revoke when this node holds no revoke capability', async () => {
        const mesh = meshFixture({
            nodeId: 'A',
            nodes: { target: cosigningPeer('target', true) },
        })
        await withPolicy(
            mesh,
            policy({ A: ['settings:node'], target: ['revoke'] })
        )

        const procedures = new RosterController()
        await expect(
            callProcedure(
                procedures.block(),
                { nodeId: 'target' },
                contextFor(mesh)
            )
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    })

    it('needs a quorum to revoke an admitter, and succeeds when a capable peer cosigns', async () => {
        const mesh = meshFixture({
            nodeId: 'A',
            nodes: {
                B: cosigningPeer('B', true),
                target: cosigningPeer('target', true),
            },
        })
        await withPolicy(
            mesh,
            policy(
                {
                    A: ['admit', 'revoke'],
                    B: ['revoke'],
                    target: ['admit', 'revoke'],
                },
                2
            )
        )

        const procedures = new RosterController()
        const result = await callProcedure<{ blocked: string[] }>(
            procedures.block(),
            { nodeId: 'target' },
            contextFor(mesh)
        )

        expect(result.blocked).toEqual(['target'])
    })

    it('fails the quorum when the peers refuse, and leaves the target unblocked', async () => {
        const mesh = meshFixture({
            nodeId: 'A',
            nodes: {
                B: cosigningPeer('B', false),
                target: cosigningPeer('target', false),
            },
        })
        await withPolicy(
            mesh,
            policy(
                {
                    A: ['admit', 'revoke'],
                    B: ['revoke'],
                    target: ['admit', 'revoke'],
                },
                2
            )
        )

        const procedures = new RosterController()
        await expect(
            callProcedure(
                procedures.block(),
                { nodeId: 'target' },
                contextFor(mesh)
            )
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        expect(
            await mesh.run(
                Effect.flatMap(AgentStore, (store) => store.blockedNodes())
            )
        ).toEqual([])
    })

    it('answers a cosign from its own policy, not the caller’s claim', async () => {
        const mesh = meshFixture({ nodeId: 'A' })
        await withPolicy(
            mesh,
            policy({ A: ['admit', 'revoke'], target: ['admit'] })
        )

        const procedures = new RosterController()
        const approved = await callProcedure<{
            approve: boolean
            nodeId: string
        }>(
            procedures.cosign(),
            { action: 'revoke', subject: 'target', requestedBy: 'A' },
            contextFor(mesh)
        )
        expect(approved).toEqual({ approve: true, nodeId: 'A', reason: null })

        const refused = await callProcedure<{ approve: boolean }>(
            procedures.cosign(),
            { action: 'revoke', subject: 'target', requestedBy: 'nobody' },
            contextFor(mesh)
        )
        expect(refused.approve).toBe(false)
    })
})
