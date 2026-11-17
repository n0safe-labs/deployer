import { describe, expect, it } from 'vitest'

import {
    isBoxRecipient,
    openBox,
    rewrapBox,
    sealBox,
    type SealedRecipient,
} from './sealed-box'

/** A real X25519 key pair, shaped like the roster's WireGuard keys (base64 raw). */
async function keypair(): Promise<{ publicKey: string; privateKey: string }> {
    const pair = await crypto.subtle.generateKey({ name: 'X25519' }, true, [
        'deriveBits',
    ])
    const raw = await crypto.subtle.exportKey('raw', pair.publicKey)
    const pkcs8 = new Uint8Array(
        await crypto.subtle.exportKey('pkcs8', pair.privateKey)
    )
    return {
        publicKey: Buffer.from(raw).toString('base64'),
        // PKCS#8 for X25519 is a fixed 16-byte header + the 32-byte scalar.
        privateKey: Buffer.from(pkcs8.subarray(16)).toString('base64'),
    }
}

describe('sealed box (NET-077)', () => {
    it('opens on every recipient node and on no other node', async () => {
        const a = await keypair()
        const b = await keypair()
        const stranger = await keypair()
        const box = await sealBox({
            id: 'tunnel-token',
            purpose: 'edge.cloudflare-tunnel',
            plaintext: 'the-secret',
            recipients: [
                { nodeId: 'node-a', publicKey: a.publicKey },
                { nodeId: 'node-b', publicKey: b.publicKey },
            ],
        })

        await expect(
            openBox(box, { nodeId: 'node-a', privateKey: a.privateKey })
        ).resolves.toBe('the-secret')
        await expect(
            openBox(box, { nodeId: 'node-b', privateKey: b.privateKey })
        ).resolves.toBe('the-secret')
        await expect(
            openBox(box, { nodeId: 'node-c', privateKey: stranger.privateKey })
        ).resolves.toBeNull()
        // A presented private key alone is not entitlement: there is no wrap to open.
        await expect(
            openBox(box, { nodeId: 'node-c', privateKey: a.privateKey })
        ).resolves.toBeNull()
        expect(isBoxRecipient(box, 'node-a')).toBe(true)
        expect(isBoxRecipient(box, 'node-c')).toBe(false)
    })

    it('refuses a tampered body or a wrap moved to another node', async () => {
        const a = await keypair()
        const b = await keypair()
        const box = await sealBox({
            id: 'db-password',
            purpose: 'service.secret',
            plaintext: 'hunter2',
            recipients: [
                { nodeId: 'node-a', publicKey: a.publicKey },
                { nodeId: 'node-b', publicKey: b.publicKey },
            ],
        })

        const tampered = {
            ...box,
            ciphertext: Buffer.from('tampered').toString('base64'),
        }
        await expect(
            openBox(tampered, { nodeId: 'node-a', privateKey: a.privateKey })
        ).resolves.toBeNull()

        // Swapping a wrap between recipients does not work: nodeId is in the wrap key's info and AAD.
        const [wrapA, wrapB] = box.wraps
        await expect(
            openBox(
                { ...box, wraps: [{ ...wrapB!, nodeId: 'node-a' }, wrapA!] },
                { nodeId: 'node-a', privateKey: a.privateKey }
            )
        ).resolves.toBeNull()
    })

    it('rewraps under a new data key on revoke, so the removed node cannot read the new value', async () => {
        const a = await keypair()
        const b = await keypair()
        const recipients: SealedRecipient[] = [
            { nodeId: 'node-a', publicKey: a.publicKey },
            { nodeId: 'node-b', publicKey: b.publicKey },
        ]
        const box = await sealBox({
            id: 'provider-token',
            purpose: 'provider.token',
            plaintext: 'v1',
            recipients,
        })

        const rotated = await rewrapBox(
            box,
            { nodeId: 'node-b', privateKey: b.privateKey },
            [{ nodeId: 'node-b', publicKey: b.publicKey }]
        )
        expect(rotated).not.toBeNull()
        await expect(
            openBox(rotated!, { nodeId: 'node-b', privateKey: b.privateKey })
        ).resolves.toBe('v1')
        await expect(
            openBox(rotated!, { nodeId: 'node-a', privateKey: a.privateKey })
        ).resolves.toBeNull()

        // The new value itself (a rotated provider token) is unreadable to the revoked node even with the old box.
        const nextValue = await sealBox({
            id: 'provider-token',
            purpose: 'provider.token',
            plaintext: 'v2',
            recipients: [{ nodeId: 'node-b', publicKey: b.publicKey }],
        })
        await expect(
            openBox(nextValue, { nodeId: 'node-a', privateKey: a.privateKey })
        ).resolves.toBeNull()
    })

    it('a node that cannot open the box cannot rewrap it', async () => {
        const a = await keypair()
        const b = await keypair()
        const box = await sealBox({
            id: 'x',
            purpose: 'x',
            plaintext: 'x',
            recipients: [{ nodeId: 'node-a', publicKey: a.publicKey }],
        })
        await expect(
            rewrapBox(
                box,
                { nodeId: 'node-b', privateKey: b.privateKey },
                [{ nodeId: 'node-b', publicKey: b.publicKey }]
            )
        ).resolves.toBeNull()
    })
})
