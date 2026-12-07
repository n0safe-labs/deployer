import z from 'zod/v4'

import { hlcStampSchema } from './hlc'

/**
 * A periodic, signed snapshot of the merged roster (NET-076).
 *
 * Every member signs the state it has converged on: the settings it holds (key, stamp and a hash of the value) and
 * the members it knows of. `root` is the SHA-256 of the canonical body, so one signature covers all of it, and a
 * node that joins later verifies the signature against the signer's own key (published in `agentInfo.signingKey`)
 * and then compares its own state to `settings`. A record whose stamp is OLDER than the checkpoint's for the same
 * key, carrying a different value, contradicts a checkpoint a member already attested — that is a backdated or
 * replayed write, and it is refused (`rules/roster-setting-merge.ts`).
 *
 * Only schema here: canonicalisation, signing and verification live in the agent's `rules/roster-checkpoint.ts`.
 */
export const rosterCheckpointSettingSchema = z.object({
    key: z.string().min(1).max(128),
    stamp: hlcStampSchema,
    /** SHA-256 hex of the value: the value itself is not in a checkpoint, so a checkpoint is safe to gossip. */
    valueHash: z.string().length(64),
})

export const rosterCheckpointMemberSchema = z.object({
    nodeId: z.string().min(1).max(256),
    /** The member's Ed25519 public key (SPKI PEM), so a joiner can verify that member's future checkpoints. */
    signingKey: z.string().min(1).max(1024),
})

export const rosterCheckpointBodySchema = z.object({
    v: z.literal(1),
    /** The member that signed this checkpoint. */
    signer: z.string().min(1).max(256),
    issuedAt: hlcStampSchema,
    /** Sorted by key, so two members holding the same state produce the same root. */
    settings: z.array(rosterCheckpointSettingSchema).max(256),
    /** Sorted by node id. */
    members: z.array(rosterCheckpointMemberSchema).max(512),
})

export const rosterCheckpointSchema = rosterCheckpointBodySchema.extend({
    /** SHA-256 hex of the canonical body. */
    root: z.string().length(64),
    /** Ed25519 signature (base64url) over `root`, by `signer`'s key. */
    signature: z.string().min(1).max(1024),
})

export type RosterCheckpointSetting = z.infer<
    typeof rosterCheckpointSettingSchema
>
export type RosterCheckpointMember = z.infer<
    typeof rosterCheckpointMemberSchema
>
export type RosterCheckpointBody = z.infer<typeof rosterCheckpointBodySchema>
export type RosterCheckpoint = z.infer<typeof rosterCheckpointSchema>
