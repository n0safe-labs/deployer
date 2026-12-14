import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type {
    MeshRosterView,
    JoinAdmissionResult,
} from '@deployer/node-agent-contracts'

import {
    signJoinToken,
    type JoinTokenClaims,
} from '../../../../local/join-token/join-token'
import { SwarmCredential } from '../../../../local/swarm-credential/swarm-credential'
import { meshFixture } from '../../testing/mesh.fixtures'

import { JoinTokens } from './join-tokens.service'
import { RosterGossip } from '../roster-gossip/roster-gossip.service'

import type { ClientContext, ClientLink } from '@orpc/client'

type Fixture = ReturnType<typeof meshFixture>

const SECRET = 'the-swarm-secret'
const SWARM = 'swarm-1'

const claimsOf = (
    over: Partial<Omit<JoinTokenClaims, 'v'>> = {}
): Omit<JoinTokenClaims, 'v'> => ({
    jti: 'jti-1',
    address: 'ws://a:3106/mesh/ws',
    swarmId: SWARM,
    nodeId: null,
    issuedAt: 1_000,
    expiresAt: 100_000,
    kind: 'node',
    scope: [],
    issuer: 'A',
    ...over,
})

const tokenOf = (
    over: Partial<Omit<JoinTokenClaims, 'v'>> = {},
    secret = SECRET
) => signJoinToken(claimsOf(over), secret)

/** A member that already holds the swarm: the one a token is redeemed against. */
const member = (nodeId = 'A', now = 1_000) =>
    meshFixture({
        nodeId,
        now,
        advertise: `ws://${nodeId}`,
        secret: SECRET,
        swarmId: SWARM,
    })

/** `fetch` that hands over the swarm credential, as the admission edge on a member would. */
const admissionServer =
    (result: Partial<JoinAdmissionResult> = {}) =>
    (): Promise<Response> =>
        Promise.resolve(
            new Response(
                JSON.stringify({
                    secret: SECRET,
                    swarmId: SWARM,
                    validUntil: 0,
                    epoch: 1,
                    ...result,
                }),
                { status: 200, headers: { 'content-type': 'application/json' } }
            )
        )

const linkInto = (mesh: Fixture): ClientLink<ClientContext> => ({
    call: (_path, input) =>
        mesh.run(new RosterGossip.live().exchange(input as MeshRosterView)),
})

describe('JoinTokens.issue', () => {
    it('signs a token that names the swarm and carries no secret', async () => {
        const a = member()

        const { token, expiresAt } = await a.run(
            new JoinTokens.live().issue(60_000)
        )

        expect(expiresAt).toBe(61_000)
        expect(token).not.toContain(SECRET)
        expect(
            await a.run(new JoinTokens.live().admit({ token, nodeId: 'B' }))
        ).toMatchObject({ secret: SECRET, swarmId: SWARM })
    })

    it('turns a standalone agent into the first node of a new swarm', async () => {
        const a = meshFixture({
            nodeId: 'A',
            now: 1_000,
            advertise: 'ws://a',
            secret: 'standalone',
        })
        expect(a.credential.swarmId()).toBeNull()

        const { token } = await a.run(new JoinTokens.live().issue(60_000))

        expect(a.credential.swarmId()).toMatch(/^swarm-/)
        expect(await a.run(new JoinTokens.live().check(token))).toBe(true)
    })

    it('binds the token to the node it names', async () => {
        const a = member()

        const { token } = await a.run(
            new JoinTokens.live().issue({ ttlMs: 60_000, nodeId: 'B' })
        )

        expect(
            await a.settle(new JoinTokens.live().admit({ token, nodeId: 'C' }))
        ).toMatchObject({
            error: { _tag: 'MeshJoinRejected', reason: 'wrong-node' },
        })
        expect(
            await a.run(new JoinTokens.live().admit({ token, nodeId: 'B' }))
        ).toMatchObject({ swarmId: SWARM })
    })
})

describe('JoinTokens.check', () => {
    it("accepts this swarm's token and refuses another secret, another swarm, expiry and garbage", async () => {
        const a = member()

        expect(await a.run(new JoinTokens.live().check(tokenOf()))).toBe(true)
        expect(
            await a.run(new JoinTokens.live().check(tokenOf({}, 'other')))
        ).toBe(false)
        expect(
            await a.run(
                new JoinTokens.live().check(tokenOf({ swarmId: 'swarm-2' }))
            )
        ).toBe(false)
        expect(
            await a.run(
                new JoinTokens.live().check(tokenOf({ expiresAt: 500 }))
            )
        ).toBe(false)
        expect(await a.run(new JoinTokens.live().check('not-a-token'))).toBe(
            false
        )
    })

    it('accepts a token that was redeemed (the fleet vouches before and after the join), but not a revoked one', async () => {
        const a = member()
        const token = tokenOf()

        expect(
            await a.run(new JoinTokens.live().admit({ token, nodeId: 'B' }))
        ).toMatchObject({ swarmId: SWARM })
        expect(await a.run(new JoinTokens.live().check(token))).toBe(true)

        await a.run(new JoinTokens.live().revoke(token))
        expect(await a.run(new JoinTokens.live().check(token))).toBe(false)
    })

    it('accepts a token minted before a rotation, inside the grace window', async () => {
        // The grace window itself is exercised end to end in `boot/node-door.spec.ts` (a token survives a rotation); here
        // the check is that the verifier tries more than the secret in force.
        const a = member()
        const token = tokenOf()

        await a.run(
            Effect.flatMap(SwarmCredential, (credential) => credential.rotate())
        )

        expect(await a.run(new JoinTokens.live().check(token))).toBe(true)
    })
})

describe('JoinTokens.admit', () => {
    it('refuses an expired token without handing the credential over', async () => {
        const a = member('A', 200_000)

        expect(
            await a.settle(
                new JoinTokens.live().admit({
                    token: tokenOf({ expiresAt: 100_000 }),
                    nodeId: 'B',
                })
            )
        ).toMatchObject({
            error: { _tag: 'MeshJoinRejected', reason: 'expired' },
        })
    })

    it('spends a token on the first redemption and refuses a replay as `used`', async () => {
        const a = member()
        const token = tokenOf()

        expect(
            await a.run(new JoinTokens.live().admit({ token, nodeId: 'B' }))
        ).toMatchObject({ swarmId: SWARM })
        expect(
            await a.settle(new JoinTokens.live().admit({ token, nodeId: 'B' }))
        ).toMatchObject({
            error: { _tag: 'MeshJoinRejected', reason: 'used' },
        })
    })

    it('refuses a token another swarm signed, and one for another swarm', async () => {
        const a = member()

        expect(
            await a.settle(
                new JoinTokens.live().admit({
                    token: tokenOf({}, 'other'),
                    nodeId: 'B',
                })
            )
        ).toMatchObject({
            error: { _tag: 'MeshJoinRejected', reason: 'bad-signature' },
        })
        expect(
            await a.settle(
                new JoinTokens.live().admit({
                    token: tokenOf({ swarmId: 'swarm-2' }),
                    nodeId: 'B',
                })
            )
        ).toMatchObject({
            error: { _tag: 'MeshJoinRejected', reason: 'wrong-swarm' },
        })
    })

    it('refuses a revoked token', async () => {
        const a = member()
        const token = tokenOf()
        await a.run(new JoinTokens.live().revoke(token))

        expect(
            await a.settle(new JoinTokens.live().admit({ token, nodeId: 'B' }))
        ).toMatchObject({
            error: { _tag: 'MeshJoinRejected', reason: 'revoked' },
        })
    })
})

describe('JoinTokens.revoke', () => {
    it('refuses a token this swarm did not sign', async () => {
        const a = member()

        expect(
            await a.settle(new JoinTokens.live().revoke(tokenOf({}, 'other')))
        ).toMatchObject({
            error: { _tag: 'MeshJoinRejected', reason: 'bad-signature' },
        })
        expect(
            await a.settle(new JoinTokens.live().revoke('not-a-token'))
        ).toMatchObject({
            error: { _tag: 'MeshJoinRejected', reason: 'malformed' },
        })
    })
})

describe('JoinTokens.redeem', () => {
    it('exchanges the token for the credential and remembers the seed, so a restart rejoins by itself', async () => {
        const b = meshFixture({ nodeId: 'B', now: 1_000, secret: 'standalone' })
        const fetchImpl = vi.fn(admissionServer())

        const result = await b.settle(
            new JoinTokens.live(fetchImpl).redeem(tokenOf())
        )

        expect(result).toMatchObject({
            value: { swarmId: SWARM, reached: false },
        })
        expect(b.credential.current()).toBe(SECRET)
        expect(b.credential.swarmId()).toBe(SWARM)
        expect(fetchImpl).toHaveBeenCalledWith(
            'http://a:3106/mesh/join',
            expect.objectContaining({ method: 'POST' })
        )
        expect(await Effect.runPromise(b.store.seeds())).toEqual([
            'ws://a:3106/mesh/ws',
        ])
    })

    it('refuses a token bound to another node without calling the issuer', async () => {
        const b = meshFixture({ nodeId: 'B', now: 1_000, secret: 'standalone' })
        const fetchImpl = vi.fn(admissionServer())

        expect(
            await b.settle(
                new JoinTokens.live(fetchImpl).redeem(tokenOf({ nodeId: 'C' }))
            )
        ).toMatchObject({
            error: { _tag: 'MeshJoinRejected', reason: 'wrong-node' },
        })
        expect(fetchImpl).not.toHaveBeenCalled()
        expect(b.credential.current()).toBe('standalone')
    })

    it('refuses an expired token and leaves the credential alone', async () => {
        const b = meshFixture({
            nodeId: 'B',
            now: 200_000,
            secret: 'standalone',
        })

        expect(
            await b.settle(new JoinTokens.live().redeem(tokenOf()))
        ).toMatchObject({
            error: { _tag: 'MeshJoinRejected', reason: 'expired' },
        })
        expect(b.credential.current()).toBe('standalone')
        expect(await Effect.runPromise(b.store.seeds())).toEqual([])
    })

    it('refuses when the issuer cannot be reached, instead of adopting a credential it was never given', async () => {
        const b = meshFixture({ nodeId: 'B', now: 1_000, secret: 'standalone' })
        const fetchImpl = vi.fn(() => Promise.reject(new Error('offline')))

        expect(
            await b.settle(new JoinTokens.live(fetchImpl).redeem(tokenOf()))
        ).toMatchObject({
            error: { _tag: 'MeshJoinRejected', reason: 'unreachable' },
        })
        expect(b.credential.current()).toBe('standalone')
    })

    it('turns the issuer refusal the joiner typed into the same fault', async () => {
        const b = meshFixture({ nodeId: 'B', now: 1_000, secret: 'standalone' })
        const fetchImpl = vi.fn(() =>
            Promise.resolve(
                new Response(JSON.stringify({ reason: 'used' }), {
                    status: 403,
                    headers: { 'content-type': 'application/json' },
                })
            )
        )

        expect(
            await b.settle(new JoinTokens.live(fetchImpl).redeem(tokenOf()))
        ).toMatchObject({
            error: { _tag: 'MeshJoinRejected', reason: 'used' },
        })
    })
})

describe('JoinTokens swarm-wide refusals', () => {
    it('carries a revocation to the rest of the swarm: another member refuses the token after one round', async () => {
        const b = member('B')
        const a = meshFixture({
            nodeId: 'A',
            now: 1_000,
            advertise: 'ws://a',
            secret: SECRET,
            swarmId: SWARM,
            nodes: { B: linkInto(b) },
        })
        const token = tokenOf()

        await a.run(new JoinTokens.live().revoke(token))
        await a.run(new RosterGossip.live().round())

        expect(await b.run(new JoinTokens.live().check(token))).toBe(false)
        expect(
            await b.settle(new JoinTokens.live().admit({ token, nodeId: 'C' }))
        ).toMatchObject({
            error: { _tag: 'MeshJoinRejected', reason: 'revoked' },
        })
    })

    it('carries a redemption the same way, so a replay is refused by a member that never saw it', async () => {
        const b = member('B')
        const a = meshFixture({
            nodeId: 'A',
            now: 1_000,
            advertise: 'ws://a',
            secret: SECRET,
            swarmId: SWARM,
            nodes: { B: linkInto(b) },
        })
        const token = tokenOf()

        await a.run(new JoinTokens.live().admit({ token, nodeId: 'B' }))
        await a.run(new RosterGossip.live().round())

        expect(
            await b.settle(new JoinTokens.live().admit({ token, nodeId: 'B' }))
        ).toMatchObject({
            error: { _tag: 'MeshJoinRejected', reason: 'used' },
        })
    })
})
