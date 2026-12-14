import { Context, Effect } from 'effect'

import type {
    MeshNodeSealedSecret,
    MeshNodeSealedSecretRevocation,
} from '@deployer/node-agent-contracts'
import {
    isBoxRecipient,
    openBox,
    rewrapBox,
    sealedBoxSchema,
    sealedSecretSettingKey,
    type SealedBox,
    type SealedRecipient,
} from '@deployer/shared/core/modules/secrets/sealed-box'

import {
    AgentStore,
    type AgentStoreError,
} from '../../../local/agent-store/agent-store'
import {
    WIREGUARD_PRIVATE_KEY_SECRET,
    WIREGUARD_PUBLIC_KEY_SECRET,
} from '../../../network/overlay/overlay'
import { nextStamp, stampOf } from '../../mesh/rules/roster-clock/roster-clock'
import { NodeAgents } from '../../mesh/services/node-agents/node-agents.service'
import { NodeIdentity } from '../../mesh/services/node-identity.service'
import { SettingSigner } from '../../mesh/services/setting-signer.service'
import {
    SealedSecretNotFound,
    SealedSecretRefused,
    SealedSecretUnreadable,
} from '../sealed-secret.errors'

export type SealedSecretsShape = {
    /**
     * The sealed secret as this node can read it: the value only when it holds a wrap and its own key opens it.
     * A node with no wrap gets `entitled: false`, never an error — the secret existing for other nodes is normal.
     */
    readonly get: (
        id: string
    ) => Effect.Effect<
        MeshNodeSealedSecret,
        AgentStoreError | SealedSecretNotFound | SealedSecretUnreadable,
        AgentStore | NodeIdentity | NodeAgents
    >
    /**
     * Drops one node's entitlement by re-sealing under a new data key for everyone else. Refused when this node
     * cannot open the current box (it cannot re-seal what it cannot read) and when that would remove the last holder.
     */
    readonly revoke: (
        id: string,
        revokedNodeId: string
    ) => Effect.Effect<
        MeshNodeSealedSecretRevocation,
        | AgentStoreError
        | SealedSecretNotFound
        | SealedSecretUnreadable
        | SealedSecretRefused,
        AgentStore | NodeIdentity | NodeAgents | SettingSigner
    >
}

/** The box a setting value holds, or a typed refusal: a peer's malformed setting must not be served as a secret. */
function parseBox(
    id: string,
    value: string | undefined
): Effect.Effect<SealedBox, SealedSecretNotFound | SealedSecretUnreadable> {
    if (value === undefined)
        return Effect.fail(new SealedSecretNotFound({ id }))
    return Effect.try({
        try: () => sealedBoxSchema.parse(JSON.parse(value) as unknown),
        catch: () =>
            new SealedSecretUnreadable({
                id,
                reason: 'the roster setting is not a sealed box',
            }),
    })
}

/**
 * Node-scoped sealed secrets (NET-077), materialised on the node that is entitled to them.
 *
 * The roster holds the box (`{ciphertext, wraps}`) as a replicated setting; the plaintext exists only in this
 * process's memory while a caller reads it. Entitlement is holding a wrap for the node's own X25519 roster key (the
 * WireGuard key the agent already publishes), so adding a node is re-sealing, and revoking one is re-sealing under a
 * new data key without it.
 */
export class SealedSecrets extends Context.Service<
    SealedSecrets,
    SealedSecretsShape
>()('node-agent/SealedSecrets') {
    static readonly live = class SealedSecretsImpl implements SealedSecretsShape {
        get(id: string): ReturnType<SealedSecretsShape['get']> {
            return Effect.gen(function* () {
                const store = yield* AgentStore
                const identity = yield* NodeIdentity
                const key = sealedSecretSettingKey(id)
                const stored = (yield* store.settings()).find(
                    (entry) => entry.key === key
                )
                const box = yield* parseBox(id, stored?.value)
                const privateKey = yield* store.secret(
                    WIREGUARD_PRIVATE_KEY_SECRET
                )
                const value =
                    privateKey === undefined
                        ? null
                        : yield* Effect.promise(() =>
                              openBox(box, {
                                  nodeId: identity.nodeId,
                                  privateKey,
                              })
                          )
                return {
                    id: box.id,
                    purpose: box.purpose,
                    entitled:
                        isBoxRecipient(box, identity.nodeId) && value !== null,
                    value,
                    recipients: box.wraps.map((wrap) => wrap.nodeId),
                    updatedAt: stored?.updatedAt ?? null,
                }
            })
        }

        revoke(
            id: string,
            revokedNodeId: string
        ): ReturnType<SealedSecretsShape['revoke']> {
            return Effect.gen(function* () {
                const store = yield* AgentStore
                const identity = yield* NodeIdentity
                const agents = yield* NodeAgents

                if (revokedNodeId === identity.nodeId)
                    return yield* new SealedSecretRefused({
                        reason: 'A node cannot revoke its own entitlement; another holder must re-seal it.',
                    })

                const key = sealedSecretSettingKey(id)
                const box = yield* parseBox(id, yield* store.setting(key))
                const privateKey = yield* store.secret(
                    WIREGUARD_PRIVATE_KEY_SECRET
                )
                if (privateKey === undefined)
                    return yield* new SealedSecretRefused({
                        reason: 'This node has no X25519 key, so it cannot open the secret it would re-seal.',
                    })

                const blocked = new Set(yield* store.blockedNodes())
                const ownPublicKey = yield* store.secret(
                    WIREGUARD_PUBLIC_KEY_SECRET
                )
                const candidates: SealedRecipient[] = [
                    ...(ownPublicKey === undefined
                        ? []
                        : [
                              {
                                  nodeId: identity.nodeId,
                                  publicKey: ownPublicKey,
                              },
                          ]),
                    ...(yield* agents.known()).flatMap((agent) =>
                        agent.overlay === null ||
                        agent.nodeId === revokedNodeId ||
                        blocked.has(agent.nodeId)
                            ? []
                            : [
                                  {
                                      nodeId: agent.nodeId,
                                      publicKey: agent.overlay.wireguardKey,
                                  },
                              ]
                    ),
                ]
                const recipients = candidates.filter(
                    (recipient) => recipient.nodeId !== revokedNodeId
                )
                if (recipients.length === 0)
                    return yield* new SealedSecretRefused({
                        reason: 'Revoking that node would leave no holder of the secret.',
                    })

                const next = yield* Effect.promise(() =>
                    rewrapBox(
                        box,
                        { nodeId: identity.nodeId, privateKey },
                        recipients
                    )
                )
                if (next === null)
                    return yield* new SealedSecretRefused({
                        reason: 'This node cannot open the current secret, so it cannot re-seal it for the remaining nodes.',
                    })

                // F-01: a re-sealed box is replicated state like any other, signed by the node that rewrapped it.
                const signer = yield* SettingSigner
                const current = (yield* store.settings()).find(
                    (entry) => entry.key === key
                )
                const stamp = nextStamp(
                    current === undefined ? null : stampOf(current),
                    Date.now(),
                    identity.nodeId
                )
                const setting = yield* signer.sign({
                    key,
                    value: JSON.stringify(next),
                    updatedAt: stamp.wall,
                    counter: stamp.counter,
                    // NET-049: the rewrap is a compare-and-set on the setting's revision, like every other replicated
                    // value; a concurrent rewrap must not be silently replaced by this one.
                    revision: (current?.revision ?? 0) + 1,
                    writer: identity.nodeId,
                })
                const written = yield* store.compareAndSetSetting(
                    current?.revision ?? null,
                    setting
                )
                if (!written.applied)
                    return yield* new SealedSecretRefused({
                        reason: 'The secret changed while it was being re-sealed; retry.',
                    })
                return {
                    id: next.id,
                    revokedNodeId,
                    recipients: next.wraps.map((wrap) => wrap.nodeId),
                    wraps: next.wraps.length,
                }
            })
        }
    }
}
