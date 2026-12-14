import { createHash, createPublicKey, verify } from 'node:crypto'

import {
    rosterCheckpointSchema,
    type HlcStamp,
    type RosterCheckpoint,
    type RosterCheckpointBody,
} from '@deployer/node-agent-contracts'

import { compareStamps, stampOf } from '../roster-clock/roster-clock'

/**
 * Signed roster checkpoints (NET-076).
 *
 * A checkpoint is the state one member converged on — every replicated setting (key, stamp and a hash of the value) and
 * every member with the key it signs with — committed to by a single root hash and an Ed25519 signature. It answers two
 * questions a joiner cannot answer from a single gossip exchange:
 *
 *   1. **Is the state it just received authentic?** It verifies the signature against the signer's published key, and the
 *      root against the body. A relay that edits the body, the root or the signature is caught here.
 *   2. **Is a record it receives now backdated?** Its newest verified checkpoint is a fence: a setting whose stamp is
 *      older than the one the checkpoint attests for the same key is a replay and is refused.
 *
 * The value itself is never in a checkpoint (only its SHA-256), so a checkpoint is safe to gossip to every member.
 */

export function sha256Hex(value: string): string {
    return createHash('sha256').update(value, 'utf8').digest('hex')
}

/**
 * JSON with object keys sorted, so the same body always hashes to the same root on every node.
 *
 * The bodies here are deliberately plain (strings, numbers, arrays and objects), so a recursive sort is the whole
 * canonicalisation: there is no `undefined`, no float and no key-order-dependent value.
 */
export function canonicalJson(value: unknown): string {
    if (Array.isArray(value)) {
        return `[${value.map((entry) => canonicalJson(entry)).join(',')}]`
    }
    if (value !== null && typeof value === 'object') {
        const record = value as Record<string, unknown>
        const fields = Object.keys(record)
            .sort()
            .map(
                (key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`
            )
        return `{${fields.join(',')}}`
    }
    return JSON.stringify(value)
}

/** The root a signature commits to: the whole body, canonicalised. */
export function checkpointRoot(body: RosterCheckpointBody): string {
    return sha256Hex(
        canonicalJson({
            v: body.v,
            signer: body.signer,
            issuedAt: body.issuedAt,
            settings: body.settings,
            members: body.members,
        })
    )
}

/** The root of what the checkpoint ATTESTs, without its own issuance stamp: equal content ⇒ equal root. */
export function checkpointContentRoot(body: RosterCheckpointBody): string {
    return sha256Hex(
        canonicalJson({
            v: body.v,
            signer: body.signer,
            settings: body.settings,
            members: body.members,
        })
    )
}

/** A setting as a checkpoint attests it: the stamp and a hash, never the value. */
export function attestedSetting(setting: {
    readonly key: string
    readonly value: string
    readonly updatedAt: number
    readonly counter?: number | null
    readonly writer: string
}): { key: string; stamp: HlcStamp; valueHash: string } {
    return {
        key: setting.key,
        stamp: stampOf(setting),
        valueHash: sha256Hex(setting.value),
    }
}

/**
 * Build the body for a checkpoint of the given state, with both lists sorted so two members holding the same state
 * produce the same root.
 */
export function buildCheckpointBody(input: {
    readonly signer: string
    readonly issuedAt: HlcStamp
    readonly settings: readonly {
        readonly key: string
        readonly value: string
        readonly updatedAt: number
        readonly counter?: number | null
        readonly writer: string
    }[]
    readonly members: readonly {
        readonly nodeId: string
        readonly signingKey: string
    }[]
}): RosterCheckpointBody {
    return {
        v: 1,
        signer: input.signer,
        issuedAt: input.issuedAt,
        settings: [...input.settings]
            .sort((left, right) => (left.key < right.key ? -1 : 1))
            .map((setting) => attestedSetting(setting)),
        members: [...input.members]
            .filter((member) => member.signingKey !== '')
            .sort((left, right) => (left.nodeId < right.nodeId ? -1 : 1))
            .map((member) => ({
                nodeId: member.nodeId,
                signingKey: member.signingKey,
            })),
    }
}

/** The checkpoint a signature turns a body into. The signature is over the root, so it covers every field. */
export function sealCheckpoint(
    body: RosterCheckpointBody,
    signature: string
): RosterCheckpoint {
    return { ...body, root: checkpointRoot(body), signature }
}

export type CheckpointVerdict =
    | { readonly ok: true }
    | {
          readonly ok: false
          readonly reason: 'malformed' | 'root-mismatch' | 'bad-signature'
      }

/**
 * Verify a checkpoint against the key the signer publishes. A tampered body fails the root; a tampered or foreign
 * signature fails the key. Both are a refusal, never a throw: the input crosses a process boundary.
 */
export function verifyCheckpoint(
    raw: unknown,
    signerPublicKey: string
): CheckpointVerdict {
    const parsed = rosterCheckpointSchema.safeParse(raw)
    if (!parsed.success) return { ok: false, reason: 'malformed' }
    const checkpoint = parsed.data
    if (checkpointRoot(checkpoint) !== checkpoint.root) {
        return { ok: false, reason: 'root-mismatch' }
    }
    if (!verifyBytes(signerPublicKey, checkpoint.root, checkpoint.signature)) {
        return { ok: false, reason: 'bad-signature' }
    }
    return { ok: true }
}

/** Ed25519 verification, with a malformed key or signature treated as a refusal. */
export function verifyBytes(
    publicKeyPem: string,
    payload: string,
    signature: string
): boolean {
    try {
        return verify(
            null,
            Buffer.from(payload, 'utf8'),
            createPublicKey(publicKeyPem),
            Buffer.from(signature, 'base64url')
        )
    } catch {
        return false
    }
}

/** A checkpoint is adopted only when it is strictly newer: re-signing the same state is not a new fact. */
export function isNewerCheckpoint(
    next: RosterCheckpoint,
    current: RosterCheckpoint | null
): boolean {
    return (
        current === null || compareStamps(next.issuedAt, current.issuedAt) > 0
    )
}

/** The stamp a checkpoint attests for `key`, or null when it does not mention the key. */
export function checkpointFence(
    checkpoint: RosterCheckpoint | null,
    key: string
): HlcStamp | null {
    const attested = checkpoint?.settings.find((setting) => setting.key === key)
    return attested?.stamp ?? null
}

export type CheckpointContradiction = {
    readonly key: string
    /** The stamp the checkpoint attests for the key. */
    readonly attested: HlcStamp
    /** The stamp of the record this node holds, which is not older than `attested`. */
    readonly found: HlcStamp
}

/**
 * Records that contradict a checkpoint: the same key, a stamp no newer than the attested one, a different value.
 *
 * This is the "a backdated record contradicts a checkpoint" check. A record strictly OLDER with the same value is not a
 * contradiction — it is a node that is simply behind, and gossip will replace it. A record with a different value at or
 * before the attested stamp claims a past that the signer already committed to differently, so it is reported.
 */
export function checkpointContradictions(
    checkpoint: RosterCheckpoint | null,
    settings: readonly {
        readonly key: string
        readonly value: string
        readonly updatedAt: number
        readonly counter?: number | null
        readonly writer: string
    }[]
): readonly CheckpointContradiction[] {
    if (checkpoint === null) return []
    const found: CheckpointContradiction[] = []
    for (const attested of checkpoint.settings) {
        const local = settings.find((setting) => setting.key === attested.key)
        if (local === undefined) continue
        const stamp = stampOf(local)
        if (compareStamps(stamp, attested.stamp) > 0) continue
        if (sha256Hex(local.value) === attested.valueHash) continue
        found.push({
            key: attested.key,
            attested: attested.stamp,
            found: stamp,
        })
    }
    return found
}
