import { Effect } from 'effect'
import { afterAll, describe, expect, it } from 'vitest'

import {
    openBox,
    sealBox,
    sealedSecretSettingKey,
} from '@deployer/shared/core/modules/secrets/sealed-box'

import { openAgentStore } from '@/local/agent-store'
import {
    WIREGUARD_PRIVATE_KEY_SECRET,
    WIREGUARD_PUBLIC_KEY_SECRET,
} from '@/network/overlay'

import {
    adminClient,
    type BootedAgent,
    bootAgent,
    freshDataDir,
    removeDataDir,
} from './boot-agent'

const run = Effect.runPromise

/** An X25519 pair shaped like the roster's WireGuard keys. */
async function keypair(): Promise<{
    readonly publicKey: string
    readonly privateKey: string
}> {
    const pair = (await crypto.subtle.generateKey({ name: 'X25519' }, true, [
        'deriveBits',
    ])) as unknown as CryptoKeyPair
    const raw = await crypto.subtle.exportKey('raw', pair.publicKey)
    const pkcs8 = new Uint8Array(
        await crypto.subtle.exportKey('pkcs8', pair.privateKey)
    )
    return {
        publicKey: Buffer.from(raw).toString('base64'),
        privateKey: Buffer.from(pkcs8.subarray(16)).toString('base64'),
    }
}

/** Write the node's roster keys before it boots, the way its WireGuard pass would. */
async function seedKeys(
    dataDir: string,
    keys: { readonly publicKey: string; readonly privateKey: string }
): Promise<void> {
    const store = await openAgentStore(dataDir)
    await run(store.putSecret(WIREGUARD_PRIVATE_KEY_SECRET, keys.privateKey))
    await run(store.putSecret(WIREGUARD_PUBLIC_KEY_SECRET, keys.publicKey))
    await run(store.close())
}

describe('node-scoped sealed secrets on real agents (NET-077)', () => {
    const running: BootedAgent[] = []
    const dirs: string[] = []

    afterAll(async () => {
        await Promise.all(
            running.map((agent) => agent.stop().catch(() => undefined))
        )
        dirs.forEach(removeDataDir)
    })

    async function boot(keys: {
        publicKey: string
        privateKey: string
    }): Promise<BootedAgent> {
        const dataDir = freshDataDir()
        await seedKeys(dataDir, keys)
        const agent = await bootAgent({ dataDir })
        running.push(agent)
        dirs.push(agent.dataDir)
        return agent
    }

    const stateOf = async (agent: BootedAgent) =>
        run(adminClient(agent).node.state({}))

    const sealedOf = async (agent: BootedAgent, id: string) =>
        run(adminClient(agent).node.sealedSecret({ id }))

    const publish = async (
        agent: BootedAgent,
        id: string,
        value: unknown
    ) => {
        await run(
            adminClient(agent).roster.setting({
                key: sealedSecretSettingKey(id),
                value: JSON.stringify(value),
            })
        )
    }

    /** What the agent currently holds for that setting, read from its own store. */
    const storedBox = async (
        agent: BootedAgent,
        id: string
    ): Promise<string | undefined> => {
        const store = await openAgentStore(agent.dataDir)
        const value = await run(store.setting(sealedSecretSettingKey(id)))
        await run(store.close())
        return value
    }

    it('decrypts on every entitled node only, and a revoke re-seals for the rest', async () => {
        const keysA = await keypair()
        const keysB = await keypair()
        const keysC = await keypair()
        const a = await boot(keysA)
        const b = await boot(keysB)
        const c = await boot(keysC)
        const aId = (await stateOf(a)).agentId
        const bId = (await stateOf(b)).agentId

        const box = await sealBox({
            id: 'provider-token',
            purpose: 'provider.token',
            plaintext: 'token-v1',
            recipients: [
                { nodeId: aId, publicKey: keysA.publicKey },
                { nodeId: bId, publicKey: keysB.publicKey },
            ],
        })
        await publish(a, 'provider-token', box)
        await publish(b, 'provider-token', box)
        await publish(c, 'provider-token', box)

        const readableA = await sealedOf(a, 'provider-token')
        expect(readableA.value).toBe('token-v1')
        expect(readableA.entitled).toBe(true)
        expect(readableA.recipients.sort()).toEqual([aId, bId].sort())

        // C was never a recipient: it holds the setting (gossip is not a secret) but cannot read it.
        const unreadableC = await sealedOf(c, 'provider-token')
        expect(unreadableC.value).toBeNull()
        expect(unreadableC.entitled).toBe(false)

        // B, an entitled holder, revokes A: a NEW data key, wrapped only for B.
        const revoked = await run(
            adminClient(b).node.revokeSealedSecret({
                id: 'provider-token',
                revokedNodeId: aId,
            })
        )
        expect(revoked.recipients).toEqual([bId])
        expect(revoked.wraps).toBe(1)

        const rotatedRaw = await storedBox(b, 'provider-token')
        expect(rotatedRaw).toBeDefined()
        expect(rotatedRaw).not.toContain('token-v1')
        const rotated = JSON.parse(rotatedRaw ?? '{}') as Parameters<
            typeof openBox
        >[0]
        // The revoked node's key opens neither the new wrap nor the body.
        await expect(
            openBox(rotated, { nodeId: aId, privateKey: keysA.privateKey })
        ).resolves.toBeNull()
        await expect(
            openBox(rotated, { nodeId: bId, privateKey: keysB.privateKey })
        ).resolves.toBe('token-v1')

        // Publish the replaced box to A (gossip would carry it); A still cannot read it.
        await publish(a, 'provider-token', rotated)
        const afterRevoke = await sealedOf(a, 'provider-token')
        expect(afterRevoke.value).toBeNull()
        expect(afterRevoke.entitled).toBe(false)
        expect(afterRevoke.recipients).toEqual([bId])

        // The surviving holder still reads the value it re-sealed.
        expect((await sealedOf(b, 'provider-token')).value).toBe('token-v1')
        expect(sealedSecretSettingKey('provider-token')).toBe(
            'sealed-secret.provider-token'
        )
    })

    it('refuses a revoke it cannot perform instead of dropping a wrap', async () => {
        const keysA = await keypair()
        const keysB = await keypair()
        const a = await boot(keysA)
        const b = await boot(keysB)
        const aId = (await stateOf(a)).agentId
        const bId = (await stateOf(b)).agentId

        const box = await sealBox({
            id: 'only-b',
            purpose: 'provider.token',
            plaintext: 'secret',
            recipients: [{ nodeId: bId, publicKey: keysB.publicKey }],
        })
        await publish(b, 'only-b', box)
        await publish(a, 'only-b', box)

        // A holds a wrap for neither, so it cannot re-seal what it cannot read.
        await expect(
            run(
                adminClient(a).node.revokeSealedSecret({
                    id: 'only-b',
                    revokedNodeId: bId,
                })
            )
        ).rejects.toBeDefined()
        // B may not revoke itself, and may not leave the secret with no holder.
        await expect(
            run(
                adminClient(b).node.revokeSealedSecret({
                    id: 'only-b',
                    revokedNodeId: bId,
                })
            )
        ).rejects.toBeDefined()
        expect((await sealedOf(b, 'only-b')).value).toBe('secret')
        expect(aId).not.toBe(bId)
    })
})
