import {
    createHash,
    createPrivateKey,
    createPublicKey,
    generateKeyPairSync,
    sign,
    verify,
} from 'node:crypto'

import {
    AUDIT_GENESIS_HASH,
    type AuditCheckpoint,
    type AuditCheckpointHead,
    type AuditReport,
    type MeshRosterEvent,
} from '@deployer/node-agent-contracts'

/**
 * The audit chain, as pure functions (NET-078).
 *
 * A chain is tamper-evident because each entry commits to the one before it: `hash` covers `prev`, so changing any field
 * of entry N changes its hash, and entry N+1 no longer links. The Ed25519 signature over `hash` additionally means a peer
 * cannot rewrite another actor's entries without that actor's key. A complete rewrite by its own key is only detectable
 * against a checkpoint (the pinned head), which is why `verify` takes one.
 */

/** What an entry carries before it is hashed and signed. */
export type AuditEntryBody = Omit<MeshRosterEvent, 'hash' | 'signature'>

export type AuditViolationCode =
    | 'gap'
    | 'broken-link'
    | 'hash-mismatch'
    | 'bad-signature'
    | 'key-changed'
    | 'time-regression'
    | 'duplicate'

export type AuditViolation = {
    readonly actor: string
    readonly seq: number
    readonly code: AuditViolationCode
    readonly detail: string
}

const digest = (value: string) =>
    createHash('sha256').update(value, 'utf8').digest('hex')

/** The digest of a change's value. The value itself is never written to the trail. */
export const auditPayloadHash = (value: string): string => digest(value)

/**
 * The canonical hash of an entry: a JSON array, so no field can be confused with a delimiter inside another. `hash` and
 * `signature` are excluded because they are what this produces.
 */
export function auditEventHash(entry: AuditEntryBody): string {
    return digest(
        JSON.stringify([
            entry.actor,
            entry.seq,
            entry.prev,
            entry.kind,
            entry.subject,
            entry.payloadHash,
            entry.issuedAt,
            entry.publicKey,
        ])
    )
}

/** Signs an entry body: the hash is what is signed, so a verifier signs nothing to check it. */
export function signAuditEntry(
    privateKeyPem: string,
    body: AuditEntryBody
): MeshRosterEvent {
    const hash = auditEventHash(body)
    const signature = sign(
        null,
        Buffer.from(hash, 'utf8'),
        createPrivateKey(privateKeyPem)
    ).toString('base64url')
    return { ...body, hash, signature }
}

/** Whether `event`'s signature is the one its own `publicKey` produced over its own `hash`. */
export function auditSignatureValid(event: MeshRosterEvent): boolean {
    try {
        return verify(
            null,
            Buffer.from(event.hash, 'utf8'),
            createPublicKey(event.publicKey),
            Buffer.from(event.signature, 'base64url')
        )
    } catch {
        // A key that is not an Ed25519 public key, or a signature that is not base64url, is simply not a valid signature.
        return false
    }
}

/** An Ed25519 keypair as PEM, for the node's audit identity. Generated once and kept in the local store. */
export function generateAuditKeyPair(): {
    readonly publicKey: string
    readonly privateKey: string
} {
    const pair = generateKeyPairSync('ed25519')
    return {
        publicKey: pair.publicKey.export({ type: 'spki', format: 'pem' }),
        privateKey: pair.privateKey.export({ type: 'pkcs8', format: 'pem' }),
    }
}

/** The single value a checkpoint is compared by: one line per head, sorted so the order cannot matter. */
export const checkpointDigest = (
    heads: readonly AuditCheckpointHead[]
): string =>
    digest(
        [...heads]
            .sort((left, right) => left.actor.localeCompare(right.actor))
            .map((head) => `${head.actor}:${String(head.seq)}:${head.hash}`)
            .join('\n')
    )

/** The checkpoint of the trail as it stands: every actor's current head. */
export function auditCheckpointOf(
    events: readonly MeshRosterEvent[],
    createdAt: number
): AuditCheckpoint {
    const heads = new Map<string, AuditCheckpointHead>()
    for (const event of events) {
        const current = heads.get(event.actor)
        if (current === undefined || event.seq > current.seq) {
            heads.set(event.actor, {
                actor: event.actor,
                seq: event.seq,
                hash: event.hash,
            })
        }
    }
    const sorted = [...heads.values()].sort((left, right) =>
        left.actor.localeCompare(right.actor)
    )
    return { digest: checkpointDigest(sorted), heads: sorted, createdAt }
}

/** One entry per line, ordered by actor then seq: the export format, and the input to an out-of-band verifier. */
export const auditEventsToJsonl = (
    events: readonly MeshRosterEvent[]
): string =>
    [...events]
        .sort(
            (left, right) =>
                left.actor.localeCompare(right.actor) || left.seq - right.seq
        )
        .map((event) => JSON.stringify(event))
        .join('\n')

/**
 * Walks every actor's chain and lists what does not hold.
 *
 * A chain starts at `seq: 1` linked to the genesis hash, or at the entry right after a checkpointed head (that is how a
 * pruned trail verifies). Each entry must link to its predecessor, hash to its own fields, carry a valid signature under
 * one unchanged key, and not stamp a time earlier than the entry before it.
 */
export function verifyAuditTrail(
    events: readonly MeshRosterEvent[],
    checkpoint: AuditCheckpoint | null = null
): Pick<
    AuditReport,
    'ok' | 'entries' | 'actors' | 'violations' | 'checkpoint'
> {
    const violations: AuditViolation[] = []
    const chains = new Map<string, MeshRosterEvent[]>()
    for (const event of events) {
        const chain = chains.get(event.actor)
        if (chain === undefined) chains.set(event.actor, [event])
        else chain.push(event)
    }

    const pinned = new Map(
        (checkpoint?.heads ?? []).map((head) => [head.actor, head])
    )
    const actors: AuditReport['actors'] = []

    for (const [actor, chain] of [...chains.entries()].sort(([left], [right]) =>
        left.localeCompare(right)
    )) {
        chain.sort((left, right) => left.seq - right.seq)
        let previous: MeshRosterEvent | undefined
        let previousHash: string | undefined
        let publicKey: string | undefined
        const seen = new Set<number>()

        for (const event of chain) {
            if (seen.has(event.seq)) {
                violations.push({
                    actor,
                    seq: event.seq,
                    code: 'duplicate',
                    detail: `two entries claim sequence ${String(event.seq)}`,
                })
                continue
            }
            seen.add(event.seq)

            if (previous === undefined) {
                const head = pinned.get(actor)
                if (event.seq === 1) {
                    if (event.prev !== AUDIT_GENESIS_HASH) {
                        violations.push({
                            actor,
                            seq: event.seq,
                            code: 'broken-link',
                            detail: 'the first entry does not link to the genesis hash',
                        })
                    }
                } else if (head === undefined) {
                    violations.push({
                        actor,
                        seq: event.seq,
                        code: 'gap',
                        detail: `the chain starts at sequence ${String(event.seq)} with no checkpoint covering the rest`,
                    })
                } else if (event.seq !== head.seq + 1) {
                    violations.push({
                        actor,
                        seq: event.seq,
                        code: 'gap',
                        detail: `the checkpoint ends at ${String(head.seq)} but the chain resumes at ${String(event.seq)}`,
                    })
                } else if (event.prev !== head.hash) {
                    violations.push({
                        actor,
                        seq: event.seq,
                        code: 'broken-link',
                        detail: "the first entry kept does not link to the checkpoint's head",
                    })
                }
                publicKey = event.publicKey
            } else {
                if (event.seq !== previous.seq + 1) {
                    violations.push({
                        actor,
                        seq: event.seq,
                        code: 'gap',
                        detail: `sequence ${String(previous.seq)} is followed by ${String(event.seq)}`,
                    })
                }
                if (event.prev !== previousHash) {
                    violations.push({
                        actor,
                        seq: event.seq,
                        code: 'broken-link',
                        detail: "prev is not the previous entry's hash",
                    })
                }
                if (event.issuedAt < previous.issuedAt) {
                    violations.push({
                        actor,
                        seq: event.seq,
                        code: 'time-regression',
                        detail: 'issuedAt is earlier than the entry before it',
                    })
                }
            }

            if (publicKey !== undefined && event.publicKey !== publicKey) {
                violations.push({
                    actor,
                    seq: event.seq,
                    code: 'key-changed',
                    detail: 'the signing key differs from the one that started this chain',
                })
            }
            const computedHash = auditEventHash(event)
            if (computedHash !== event.hash) {
                violations.push({
                    actor,
                    seq: event.seq,
                    code: 'hash-mismatch',
                    detail: 'the entry does not hash to its own hash',
                })
            } else if (!auditSignatureValid(event)) {
                violations.push({
                    actor,
                    seq: event.seq,
                    code: 'bad-signature',
                    detail: "the signature is not valid under the entry's public key",
                })
            }
            // A tampered entry's stored hash is not trusted for the next link: the
            // chain continues from the hash its fields actually produce.
            previousHash = computedHash
            previous = event
        }

        actors.push({
            actor,
            length: chain.length,
            head: chain[chain.length - 1]?.hash ?? AUDIT_GENESIS_HASH,
        })
    }

    return {
        ok: violations.length === 0,
        entries: events.length,
        actors,
        violations,
        checkpoint,
    }
}
