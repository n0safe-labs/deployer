import '@orpc/effect/extensions/effect'

import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'

import { AgentStore } from '../../../local/agent-store/agent-store'
import { ROSTER_AUTHORITY_SETTING } from '../rules/roster-authority/roster-authority'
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

    describe('RosterController compare-and-set (NET-049)', () => {
        it('applies matching revisions, and refuses a stale one with the current value', async () => {
            const mesh = meshFixture({ nodeId: 'A' })
            await withPolicy(mesh, policy({ A: ['settings:node'] }))
            const procedures = new RosterController()
            const context = contextFor(mesh)

            const first = await callProcedure<{
                applied: boolean
                setting?: { value: string; revision: number }
            }>(
                procedures.setting(),
                {
                    key: 'node.doors',
                    value: '{"v":1}',
                    expectedRevision: null,
                },
                context
            )
            expect(first.applied).toBe(true)
            expect(first.setting).toMatchObject({
                value: '{"v":1}',
                revision: 1,
            })

            const second = await callProcedure<{
                applied: boolean
                setting?: { revision: number }
            }>(
                procedures.setting(),
                {
                    key: 'node.doors',
                    value: '{"v":2}',
                    expectedRevision: 1,
                },
                context
            )
            expect(second.applied).toBe(true)
            expect(second.setting?.revision).toBe(2)

            const stale = await callProcedure<{
                applied: boolean
                current: { value: string; revision: number } | null
            }>(
                procedures.setting(),
                {
                    key: 'node.doors',
                    value: '{"v":"lost"}',
                    expectedRevision: 1,
                },
                context
            )
            expect(stale).toEqual({
                applied: false,
                current: expect.objectContaining({
                    value: '{"v":2}',
                    revision: 2,
                }),
            })
            expect(
                await mesh.run(
                    Effect.flatMap(AgentStore, (store) =>
                        store.setting('node.doors')
                    )
                )
            ).toBe('{"v":2}')
        })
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

describe('RosterController blocks (F-11)', () => {
    it('exposes the current blocks in the view, and refuses an unblock from a member without authority', async () => {
        const mesh = meshFixture({ nodeId: 'A' })
        await withPolicy(
            mesh,
            policy({ A: ['settings:node'], target: ['revoke'] })
        )
        await Effect.runPromise(mesh.store.blockNode('B', 'A'))

        const procedures = new RosterController()
        const view = await callProcedure<{
            blocked: readonly { nodeId: string; by: string }[]
        }>(procedures.view(), {}, contextFor(mesh))
        expect(view.blocked.map((entry) => entry.nodeId)).toEqual(['B'])
        expect(view.blocked[0]?.by).toBe('A')

        await expect(
            callProcedure(
                procedures.unblock(),
                { nodeId: 'B' },
                contextFor(mesh)
            )
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        expect(
            await mesh.run(
                Effect.flatMap(AgentStore, (store) => store.blockedNodes())
            )
        ).toEqual(['B'])
    })

    it('lifts a block with a newer tombstone rather than deleting the entry', async () => {
        const mesh = meshFixture({ nodeId: 'A', now: 1_000 })
        await Effect.runPromise(mesh.store.blockNode('B', 'A'))
        mesh.clock.now = 2_000

        const procedures = new RosterController()
        const result = await callProcedure<{ blocked: readonly string[] }>(
            procedures.unblock(),
            { nodeId: 'B' },
            contextFor(mesh)
        )

        expect(result.blocked).toEqual([])
        expect(
            await mesh.run(
                Effect.flatMap(AgentStore, (store) => store.blockEntries())
            )
        ).toEqual([
            {
                nodeId: 'B',
                blocked: false,
                updatedAt: 2_000,
                by: 'A',
                approvedBy: [],
            },
        ])
    })
})
