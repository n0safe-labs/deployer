import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { AgentStore } from '../../../../local/agent-store/agent-store'
import { ROSTER_AUTHORITY_SETTING } from '../../rules/roster-authority/roster-authority'
import { meshFixture } from '../../testing/mesh.fixtures'

import { RosterQuorum } from './roster-quorum.service'

import type { ClientContext, ClientLink } from '@orpc/client'

type Link = ClientLink<ClientContext>

const policy = (capabilities: Record<string, string[]>, quorum: number) =>
    JSON.stringify({
        version: 1,
        capabilities,
        quorum: { revoke: quorum },
    })

const cosigns = (nodeId: string, approve: boolean): Link => ({
    call: (path, input) => {
        expect(path).toEqual(['roster', 'cosign'])
        expect(input).toMatchObject({ action: 'revoke', subject: 'target' })
        return Promise.resolve({
            approve,
            nodeId,
            reason: approve ? null : `${nodeId} says no`,
        })
    },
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

describe('RosterQuorum (IDEA-004)', () => {
    it('counts the initiator and stops at the first distinct approver when two are needed', async () => {
        const mesh = meshFixture({
            nodeId: 'A',
            nodes: {
                B: cosigns('B', true),
                C: cosigns('C', false),
            },
        })
        await withPolicy(
            mesh,
            policy(
                {
                    A: ['admit', 'revoke'],
                    B: ['revoke'],
                    C: ['revoke'],
                    target: ['admit'],
                },
                2
            )
        )

        const outcome = await mesh.run(
            new RosterQuorum.live().collect('A', 'target')
        )

        expect(outcome).toEqual({
            approved: ['A', 'B'],
            required: 2,
            reached: true,
        })
    })

    it('fails when the capable members refuse, and never counts the subject itself', async () => {
        const mesh = meshFixture({
            nodeId: 'A',
            nodes: {
                B: cosigns('B', false),
                C: cosigns('C', false),
                target: cosigns('target', true),
            },
        })
        await withPolicy(
            mesh,
            policy(
                {
                    A: ['admit', 'revoke'],
                    B: ['revoke'],
                    C: ['revoke'],
                    target: ['admit', 'revoke'],
                },
                3
            )
        )

        const outcome = await mesh.run(
            new RosterQuorum.live().collect('A', 'target')
        )

        expect(outcome.approved).toEqual(['A'])
        expect(outcome.required).toBe(3)
        expect(outcome.reached).toBe(false)
    })

    it('needs one approval for a plain member, even with a quorum configured', async () => {
        const mesh = meshFixture({ nodeId: 'A' })
        await withPolicy(mesh, policy({ A: ['revoke'], B: ['revoke'] }, 3))

        const outcome = await mesh.run(
            new RosterQuorum.live().collect('A', 'plain')
        )

        expect(outcome).toEqual({
            approved: ['A'],
            required: 1,
            reached: true,
        })
    })

    it('refuses to start when the initiator holds no revoke capability', async () => {
        const mesh = meshFixture({ nodeId: 'A' })
        await withPolicy(mesh, policy({ B: ['revoke'] }, 1))

        const outcome = await mesh.run(
            new RosterQuorum.live().collect('A', 'target')
        )

        expect(outcome).toEqual({ approved: [], required: 1, reached: false })
    })
})
