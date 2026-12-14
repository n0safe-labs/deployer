import { generateKeyPairSync, sign } from 'node:crypto'

import { describe, expect, it, vi } from 'vitest'

import {
    authenticate,
    memoryReplayGuard,
    meshSignaturePayload,
    meshSignatureVerifier,
    Unauthenticated,
    type MeshRosterMember,
} from './credentials/credentials'

/**
 * `AUTH-058`: a node proves itself with an Ed25519 signature from its ACTIVE roster entry.
 *
 * No shared secret exists in these cases: the private key never leaves the member, and revoking the roster row is the
 * whole revocation story.
 */

const { privateKey, publicKey } = generateKeyPairSync('ed25519')
const pem = publicKey.export({ type: 'spki', format: 'pem' })
const now = new Date('2026-11-16T12:00:00.000Z')
const timestamp = String(now.getTime() / 1000)

const member: MeshRosterMember = {
    id: 'node-a',
    publicKey: pem,
    active: true,
    role: 'operator',
}

function requestFor(
    overrides: {
        method?: string
        path?: string
        body?: string
        timestamp?: string
        nonce?: string
        signature?: string
    } = {}
) {
    const method = overrides.method ?? 'POST'
    const path = overrides.path ?? '/orpc/node.status'
    const body = overrides.body ?? '{"nodeId":"node-a"}'
    const ts = overrides.timestamp ?? timestamp
    const nonce = overrides.nonce ?? 'nonce-1'
    const payload = meshSignaturePayload({
        method,
        path,
        body,
        timestamp: ts,
        nonce,
    })
    const signature = sign(null, Buffer.from(payload, 'utf8'), privateKey)

    return {
        headers: new Headers({
            'x-mesh-member': member.id,
            'x-mesh-timestamp': ts,
            'x-mesh-nonce': nonce,
            'x-mesh-signature':
                overrides.signature ?? signature.toString('base64'),
        }),
        method,
        path,
        body,
        now,
    }
}

describe('meshSignatureVerifier', () => {
    const verifier = (active = true) =>
        meshSignatureVerifier({
            roster: (id) =>
                Promise.resolve(
                    id === member.id ? { ...member, active } : null
                ),
            replay: memoryReplayGuard(),
        })

    it('authenticates an active member and names the signature as the credential', async () => {
        const actor = await authenticate(requestFor(), [verifier()])

        expect(actor).toMatchObject({
            id: 'node-a',
            principal: 'mesh_member',
            credential: 'mesh_signature',
            role: 'operator',
            assurance: { aal: 0 },
        })
    })

    it('refuses a member the roster revoked', async () => {
        await expect(
            authenticate(requestFor(), [verifier(false)])
        ).rejects.toBeInstanceOf(Unauthenticated)
    })

    it('refuses an unknown member', async () => {
        const unknown = meshSignatureVerifier({
            roster: () => Promise.resolve(null),
            replay: memoryReplayGuard(),
        })
        await expect(
            authenticate(requestFor(), [unknown])
        ).rejects.toBeInstanceOf(Unauthenticated)
    })

    it('binds the signature to method, path and body', async () => {
        const valid = requestFor()

        await expect(
            authenticate({ ...valid, path: '/orpc/node.delete' }, [verifier()])
        ).rejects.toBeInstanceOf(Unauthenticated)
        await expect(
            authenticate({ ...valid, body: '{"nodeId":"node-b"}' }, [
                verifier(),
            ])
        ).rejects.toBeInstanceOf(Unauthenticated)
        await expect(
            authenticate({ ...valid, method: 'DELETE' }, [verifier()])
        ).rejects.toBeInstanceOf(Unauthenticated)
    })

    it('refuses a stale timestamp', async () => {
        const stale = String(now.getTime() / 1000 - 301)
        await expect(
            authenticate(requestFor({ timestamp: stale }), [verifier()])
        ).rejects.toBeInstanceOf(Unauthenticated)
    })

    it('refuses a replayed nonce', async () => {
        const verifierWithReplay = verifier()
        await authenticate(requestFor(), [verifierWithReplay])

        await expect(
            authenticate(requestFor(), [verifierWithReplay])
        ).rejects.toBeInstanceOf(Unauthenticated)
    })

    it('does not claim a nonce before the signature is proved', async () => {
        const replay = { claim: vi.fn(() => Promise.resolve(true)) }
        const bad = requestFor({ signature: Buffer.alloc(64).toString('hex') })
        const guarded = meshSignatureVerifier({
            roster: () => Promise.resolve(member),
            replay,
        })

        await expect(authenticate(bad, [guarded])).rejects.toBeInstanceOf(
            Unauthenticated
        )
        expect(replay.claim).not.toHaveBeenCalled()
    })

    it('leaves the bare shared-secret path unmatched', () => {
        const bare = meshSignatureVerifier({
            roster: () => Promise.resolve(member),
            replay: memoryReplayGuard(),
        })
        expect(
            bare.matches({
                headers: new Headers({ 'x-mesh-internal-key': 'secret' }),
            })
        ).toBe(false)
    })
})
