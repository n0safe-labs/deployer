import {
    createPrivateKey,
    createPublicKey,
    generateKeyPairSync,
    sign,
    verify,
} from 'node:crypto'

import type { MeshSetting } from '@deployer/node-agent-contracts'

/**
 * Signed replicated settings (F-01).
 *
 * A replicated setting is cluster state that any member can relay and every node applies, so the value itself must say
 * who wrote it and prove it: `node.doors` steers ingress traffic, and unsigned it was only as trustworthy as the sender
 * of the gossip that carried it. The rules here are total and pure, so a receiver evaluates exactly the same answer as
 * every other node:
 *
 *   - **allowlisted** — only the keys the platform replicates may travel: `node.doors`, `ingress.lanes`,
 *     `dns.records`, `roster.authority`, and the `edge.` / `sealed-secret.` namespaces. An unknown key is refused, so a
 *     member cannot invent state that a future reader would trust.
 *   - **signed** — `writer` names the node whose agent signed the canonical content with the Ed25519 key it publishes in
 *     its roster entry, and `signature` is that signature. A missing writer or signature is refused.
 *   - **right writer** — the writer must be a node this receiver knows the key of, and must hold the key's prefix
 *     capability in `roster.authority` (`settings:node` for `node.doors`, and so on). A signature by another member,
 *     or by an unknown key, is refused and logged.
 *
 * The clock (`updatedAt` plus the HLC `counter`, NET-076) still decides which of two valid values wins; a replayed
 * older value loses to the newer one, and a value older than a stored checkpoint is refused as a replay
 * (`rules/roster-setting-merge.ts`).
 */

/** The signature a setting carries, over the fields that define it. */
export type SignedSettingContent = {
    readonly key: string
    readonly value: string
    readonly updatedAt: number
    readonly writer: string
    /**
     * The hybrid logical clock's counter (NET-076). It is inside the signature, otherwise a relay could re-stamp a
     * valid value to make it lose (or win) a merge without touching the value itself.
     */
    readonly counter: number
    /** The compare-and-set revision (NET-049), also signed so a relay cannot rewrite the CAS order. */
    readonly revision: number
}

/**
 * The bytes a signature covers: the fields as a JSON array, in this fixed order.
 *
 * An array, not an object, so the encoding cannot depend on property order, and JSON's own escaping means a value
 * containing a newline or a quote cannot be shifted into another field.
 */
export function canonicalSettingContent(setting: SignedSettingContent): string {
    return JSON.stringify([
        setting.key,
        setting.value,
        setting.updatedAt,
        setting.writer,
        setting.counter,
        setting.revision,
    ])
}

/** One agent's Ed25519 keypair, PEM-encoded so it persists in the node's store. */
export type SettingKeyPair = {
    readonly privateKey: string
    readonly publicKey: string
}

export function generateSettingKeyPair(): SettingKeyPair {
    const pair = generateKeyPairSync('ed25519')
    return {
        privateKey: pair.privateKey.export({
            type: 'pkcs8',
            format: 'pem',
        }),
        publicKey: pair.publicKey.export({
            type: 'spki',
            format: 'pem',
        }),
    }
}

export function signSetting(
    setting: SignedSettingContent,
    privateKey: string
): string {
    return sign(
        null,
        Buffer.from(canonicalSettingContent(setting), 'utf8'),
        createPrivateKey(privateKey)
    ).toString('base64url')
}

/** Whether `signature` is `writer`'s signature over `setting`. A malformed key or signature is a refusal, not a throw. */
export function verifySetting(
    setting: SignedSettingContent,
    signature: string,
    writerPublicKey: string
): boolean {
    try {
        return verify(
            null,
            Buffer.from(canonicalSettingContent(setting), 'utf8'),
            createPublicKey(writerPublicKey),
            Buffer.from(signature, 'base64url')
        )
    } catch {
        return false
    }
}

/** The keys the platform replicates at all, and the capability a writer needs for each (F-01 allowlist). */
const REPLICATED_KEYS: readonly {
    readonly key?: string
    readonly prefix?: string
    readonly capability: string
}[] = [
    { key: 'node.doors', capability: 'settings:node' },
    { key: 'ingress.lanes', capability: 'settings:ingress' },
    { key: 'dns.records', capability: 'settings:dns' },
    { key: 'roster.authority', capability: 'settings:roster' },
    { prefix: 'edge.', capability: 'settings:edge' },
    { prefix: 'dr.', capability: 'settings:dr' },
    { prefix: 'sealed-secret.', capability: 'settings:sealed-secret' },
]

/** The capability a writer needs for `key`, or null when the key is not on the allowlist. */
export function settingWriterCapability(key: string): string | null {
    for (const entry of REPLICATED_KEYS) {
        if (entry.key !== undefined && entry.key === key)
            return entry.capability
        if (entry.prefix !== undefined && key.startsWith(entry.prefix)) {
            return entry.capability
        }
    }
    return null
}

export type SettingVerdict =
    | { readonly ok: true }
    | {
          readonly ok: false
          readonly reason:
              | 'not-allowlisted'
              | 'unsigned'
              | 'unknown-writer'
              | 'bad-signature'
              | 'wrong-writer'
      }

/**
 * Whether a setting may be stored, given the writer's published key (null when this node has never been told it) and
 * whether the roster authority lets that writer hold the key's prefix.
 */
export function verifyReplicatedSetting(input: {
    readonly setting: Pick<
        MeshSetting,
        | 'key'
        | 'value'
        | 'updatedAt'
        | 'writer'
        | 'signature'
        | 'counter'
        | 'revision'
    >
    readonly writerKey: string | null
    /** `RosterAuthority.mayWrite(writer, key)`: the per-key writer rule. */
    readonly mayWrite: boolean
}): SettingVerdict {
    const { setting } = input
    if (settingWriterCapability(setting.key) === null) {
        return { ok: false, reason: 'not-allowlisted' }
    }
    if (setting.writer === '' || setting.signature === '') {
        return { ok: false, reason: 'unsigned' }
    }
    if (input.writerKey === null) {
        return { ok: false, reason: 'unknown-writer' }
    }
    if (!verifySetting(setting, setting.signature, input.writerKey)) {
        return { ok: false, reason: 'bad-signature' }
    }
    return input.mayWrite ? { ok: true } : { ok: false, reason: 'wrong-writer' }
}
