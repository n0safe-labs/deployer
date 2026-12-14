import { createServer } from 'node:http'

import '@orpc/effect/extensions/effect'

import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { effectContext } from '@deployer/nest-effect/testing'
import { type MeshRosterEvent } from '@deployer/node-agent-contracts'
import { callProcedure } from '@deployer/orpc-utils/testing'

import { AgentStore } from '../../local/agent-store/agent-store'
import { NodeDoorController } from '../node/node-door.controller'

import { RosterController } from './controllers/roster.controller'
import { auditPayloadHash } from './rules/audit-event/audit-event'
import { ROSTER_AUTHORITY_SETTING } from './rules/roster-authority/roster-authority'
import { JoinTokens } from './services/join-tokens/join-tokens.service'
import { meshFixture } from './testing/mesh.fixtures'

import type { AddressInfo } from 'node:net'

const policy = (capabilities: Record<string, string[]>) =>
    JSON.stringify({
        version: 1,
        capabilities,
        quorum: { revoke: 1 },
    })

const contextFor = (mesh: ReturnType<typeof meshFixture>) => ({
    ...effectContext(mesh.context),
    nodeDoor: true,
})

const events = (mesh: ReturnType<typeof meshFixture>) =>
    mesh.run(Effect.flatMap(AgentStore, (store) => store.events()))

const kinds = (entries: readonly MeshRosterEvent[]) =>
    entries.map((entry) => entry.kind)

/**
 * F-15: the four operator actions the production-readiness pass names — join, rotate, block, configure — each leave a
 * signed entry in the same audit chain the membership changes already use. The assertions read the store, not the
 * response, because the response is what the caller asked for and the trail is what an auditor reads later.
 */
describe('audit emission (F-15)', () => {
    it('records a join with the token it redeemed, hashed', async () => {
        // The token's advertised address is where the joiner fetches the credential over HTTP (F-10), so the fixture
        // needs a real responder to redeem against.
        const issued: { swarmId: string } = { swarmId: '' }
        const server = createServer((request, response) => {
            void request.resume()
            response.writeHead(200, { 'content-type': 'application/json' }).end(
                JSON.stringify({
                    secret: 'joined-swarm-secret-at-least-32-chars',
                    swarmId: issued.swarmId,
                    validUntil: 0,
                    epoch: 1_000,
                })
            )
        })
        await new Promise<void>((resolve) =>
            server.listen(0, '127.0.0.1', resolve)
        )
        const { port } = server.address() as AddressInfo
        const mesh = meshFixture({
            advertise: `ws://127.0.0.1:${String(port)}`,
        })

        try {
            const token = await mesh.run(
                Effect.flatMap(JoinTokens, (tokens) =>
                    tokens.issue({ ttlMs: 60_000, nodeId: 'A' })
                )
            )
            issued.swarmId = mesh.credential.swarmId() ?? ''

            await callProcedure(
                new RosterController().join(),
                { token: token.token },
                contextFor(mesh)
            )

            const trail = await events(mesh)
            expect(kinds(trail)).toContain('member.join')
            expect(
                trail.find((entry) => entry.kind === 'member.join')
            ).toMatchObject({ subject: 'A' })
        } finally {
            await new Promise<void>((resolve) =>
                server.close(() => {
                    resolve()
                })
            )
        }
    })

    it('records a credential rotation', async () => {
        const mesh = meshFixture()

        await callProcedure(
            new RosterController().rotate(),
            {},
            contextFor(mesh)
        )

        expect(kinds(await events(mesh))).toContain('credential.rotate')
    })

    it('records a block as the member leaving', async () => {
        const mesh = meshFixture()
        await mesh.run(
            Effect.flatMap(AgentStore, (store) =>
                store.putSetting(
                    ROSTER_AUTHORITY_SETTING,
                    policy({ A: ['revoke'] }),
                    1_000
                )
            )
        )

        await callProcedure(
            new RosterController().block(),
            { nodeId: 'target' },
            contextFor(mesh)
        )

        const trail = await events(mesh)
        expect(
            trail.find((entry) => entry.kind === 'member.leave')
        ).toMatchObject({ subject: 'target' })
    })

    it('records a node configuration without any value in it', async () => {
        const mesh = meshFixture()

        await callProcedure(
            new NodeDoorController().configure(),
            {
                nodeId: '0192f5c1-8f3b-4f2e-9a4d-2b7c1d3e5f60',
                databaseUrl: 'postgres://user:password@db/app',
            },
            contextFor(mesh)
        )

        const entry = (await events(mesh)).find(
            (candidate) => candidate.kind === 'node.configure'
        )
        expect(entry).toMatchObject({ subject: 'A' })
        // The digest is over the patch's key set: a credential in the patch never reaches the trail, not even hashed.
        expect(entry?.payloadHash).toBe(auditPayloadHash('databaseUrl,nodeId'))
    })
})
