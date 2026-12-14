import { createPrivateKey, createPublicKey, sign } from 'node:crypto'

import { Context, Effect } from 'effect'

import type { MeshSetting } from '@deployer/node-agent-contracts'

import {
    AgentStore,
    type AgentStoreError,
} from '../../../local/agent-store/agent-store'
import {
    generateSettingKeyPair,
    signSetting,
    type SignedSettingContent,
} from '../rules/replicated-setting/replicated-setting'

/** This node's Ed25519 setting keypair, generated on first use and kept in the node's own store. */
const PRIVATE_KEY_SECRET = 'setting.signing.private'
const PUBLIC_KEY_SECRET = 'setting.signing.public'

export type SettingSignerShape = {
    /** The public key this node publishes in its roster entry, so peers can verify what it signed. */
    readonly publicKey: () => Effect.Effect<string, AgentStoreError, AgentStore>
    /** Signs one setting as this node's writer, returning exactly the envelope gossip will carry. */
    readonly sign: (
        setting: SignedSettingContent
    ) => Effect.Effect<MeshSetting, AgentStoreError, AgentStore>
    /**
     * The same key over arbitrary bytes (NET-076): a roster checkpoint signs its root, so a member's checkpoints and its
     * settings are provably by one identity, and a joiner verifies both against the single key in its roster entry.
     */
    readonly signBytes: (
        payload: string
    ) => Effect.Effect<string, AgentStoreError, AgentStore>
}

/**
 * Signs this node's replicated settings (F-01).
 *
 * The keypair belongs to the node, not to the swarm, so a signature names one writer and no other member can produce it
 * — which is what makes a peer's rewrite of `node.doors` detectable. It is generated once and persisted beside the
 * node's WireGuard key; the public half travels in every roster exchange.
 */
export class SettingSigner extends Context.Service<
    SettingSigner,
    SettingSignerShape
>()('node-agent/SettingSigner') {
    static readonly live = class SettingSignerImpl implements SettingSignerShape {
        private keys: { privateKey: string; publicKey: string } | undefined

        private read(): Effect.Effect<
            { privateKey: string; publicKey: string },
            AgentStoreError,
            AgentStore
        > {
            const keys = this.keys
            if (keys !== undefined) return Effect.succeed(keys)
            return Effect.gen({ self: this }, function* () {
                const store = yield* AgentStore
                let privateKey = yield* store.secret(PRIVATE_KEY_SECRET)
                let publicKey = yield* store.secret(PUBLIC_KEY_SECRET)
                if (privateKey === undefined) {
                    // Two first uses can race (a settings write and a gossip view on a fresh node). The store decides the
                    // winner, so both sides converge on the key that is actually persisted.
                    const generated = generateSettingKeyPair()
                    const stored = yield* store.putSecretIfAbsent(
                        PRIVATE_KEY_SECRET,
                        generated.privateKey
                    )
                    privateKey = stored
                        ? generated.privateKey
                        : ((yield* store.secret(PRIVATE_KEY_SECRET)) ??
                          generated.privateKey)
                    publicKey = stored
                        ? generated.publicKey
                        : yield* store.secret(PUBLIC_KEY_SECRET)
                }
                const final = {
                    privateKey,
                    publicKey:
                        publicKey ??
                        createPublicKey(privateKey).export({
                            type: 'spki',
                            format: 'pem',
                        }),
                }
                if (publicKey === undefined) {
                    yield* store.putSecret(PUBLIC_KEY_SECRET, final.publicKey)
                }
                this.keys = final
                return final
            })
        }

        publicKey() {
            return this.read().pipe(Effect.map((keys) => keys.publicKey))
        }

        sign(setting: SignedSettingContent) {
            return this.read().pipe(
                Effect.map((keys) => ({
                    key: setting.key,
                    value: setting.value,
                    updatedAt: setting.updatedAt,
                    counter: setting.counter,
                    revision: setting.revision,
                    writer: setting.writer,
                    signature: signSetting(setting, keys.privateKey),
                }))
            )
        }

        signBytes(payload: string) {
            return this.read().pipe(
                Effect.map((keys) =>
                    sign(
                        null,
                        Buffer.from(payload, 'utf8'),
                        createPrivateKey(keys.privateKey)
                    ).toString('base64url')
                )
            )
        }
    }
}
