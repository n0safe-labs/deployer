import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * The audit trail (C10, NET-078).
 *
 * Every membership change, credential rotation and replicated-setting write is appended to a per-actor chain:
 * `{actor, seq, prev, kind, subject, payloadHash, issuedAt}` signed by the actor's Ed25519 key, where `prev` is the
 * previous entry's `hash`. A later entry is a commitment to the whole chain before it, so editing, inserting or removing
 * an entry breaks every entry after it on that actor's chain.
 *
 * The payload itself is never stored, only its digest: an audit log says that a value changed, not what it was.
 */

/** The entry that precedes `seq: 1`: 64 zeroes instead of a hash, so a chain has no special case at its head. */
export const AUDIT_GENESIS_HASH = '0'.repeat(64)

const sha256Hex = z.string().regex(/^[0-9a-f]{64}$/)

/** What an entry records. Bounded on purpose: a verifier must be able to enumerate every kind it understands. */
export const rosterEventKindSchema = z.enum([
    'setting.write',
    'setting.delete',
    'member.join',
    'member.leave',
    'member.unblock',
    'credential.rotate',
    // NET-075: time-boxed, scoped admissions. The member's kind and scope are in the entry's subject, so a trail
    // reader can see who was let in for how long without the payload.
    'admission.issue',
    'admission.redeem',
    'admission.revoke',
    // F-15: every write that created or changed this node's own record, so an operator can answer "who configured
    // this node, and when" from the same signed trail the membership changes live in.
    'node.configure',
])

export type RosterEventKind = z.infer<typeof rosterEventKindSchema>

/**
 * One signed, hash-chained audit entry.
 *
 * `publicKey` travels with the entry so a verifier that only holds the log can check the signature; the key must stay the
 * same for the whole chain, which is what stops one actor's history from being spliced with a new key.
 */
export const meshRosterEventSchema = z.object({
    actor: z.string().min(1).max(256),
    seq: z.number().int().positive(),
    prev: sha256Hex,
    kind: rosterEventKindSchema,
    /** The key that changed, the node that left, the node that joined — the object, never the payload. */
    subject: z.string().min(1).max(512),
    /** SHA-256 of the value, or of the empty string when the change carries no payload. */
    payloadHash: sha256Hex,
    issuedAt: z.number().int().nonnegative(),
    publicKey: z.string().min(1).max(2048),
    hash: sha256Hex,
    signature: z.string().min(1).max(2048),
})

export type MeshRosterEvent = z.infer<typeof meshRosterEventSchema>

/** The head of one actor's chain: what a checkpoint pinned. */
export const auditCheckpointHeadSchema = z.object({
    actor: z.string().min(1).max(256),
    seq: z.number().int().positive(),
    hash: sha256Hex,
})

export type AuditCheckpointHead = z.infer<typeof auditCheckpointHeadSchema>

/**
 * A checkpoint pins every chain's head at one instant. It is the cut-off a snapshot/prune continues from: entries older
 * than the pinned head may be dropped, and `verify` accepts a chain that starts after `seq` only when its `prev` is the
 * pinned hash.
 */
export const auditCheckpointSchema = z.object({
    /** SHA-256 over the sorted `actor:seq:hash` lines: one value to compare out of band. */
    digest: sha256Hex,
    heads: z.array(auditCheckpointHeadSchema).max(4096),
    createdAt: z.number().int().nonnegative(),
})

export type AuditCheckpoint = z.infer<typeof auditCheckpointSchema>

/** One break in one chain, reported rather than thrown: a verification walks the whole log and lists every problem. */
export const auditViolationSchema = z.object({
    actor: z.string().min(1).max(256),
    seq: z.number().int().nonnegative(),
    code: z.enum([
        'gap',
        'broken-link',
        'hash-mismatch',
        'bad-signature',
        'key-changed',
        'time-regression',
        'duplicate',
    ]),
    detail: z.string().min(1).max(512),
})

export const auditReportSchema = z.object({
    /** No violation at all: a `false` here is the tamper signal, and `violations` says where. */
    ok: z.boolean(),
    entries: z.number().int().nonnegative(),
    actors: z.array(
        z.object({
            actor: z.string().min(1).max(256),
            length: z.number().int().nonnegative(),
            head: sha256Hex,
        })
    ),
    violations: z.array(auditViolationSchema),
    /** The checkpoint `verify` used, if this node has ever written one. */
    checkpoint: auditCheckpointSchema.nullable(),
    /** JSON Lines, one entry per line, when the caller asked for an export. */
    jsonl: z.string().nullable(),
})

export type AuditReport = z.infer<typeof auditReportSchema>

export const meshRosterAuditInput = z.object({
    /** Include the JSON-Lines export in the answer. Verification always runs. */
    export: z.boolean().default(false),
})

const meshRosterAuditOps = standard.zod(auditReportSchema, 'meshRosterAudit')

/** Verifies every actor's chain on this agent and, on demand, returns the whole trail as JSON Lines. */
export const meshRosterAuditContract = meshRosterAuditOps
    .create()
    .path('/audit')
    .input((b) => b.body(meshRosterAuditInput))
    .output(auditReportSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
