import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * A replicated roster setting: the API publishes it to this node's agent, and the agents gossip it to each other, so a
 * node converges its doors (or whatever the setting drives) even when the API runs elsewhere — or nowhere.
 *
 * The merge order is total and deterministic on every member (NET-076): `revision` first (NET-049's compare-and-set),
 * then the hybrid logical clock `(updatedAt, counter)`, then `writer`. Two nodes that gossip the same key in either
 * order therefore agree on one value instead of each keeping its own copy of an equal stamp.
 *
 * `writer` and `signature` are what make the value trustworthy: the writer is the node whose agent signed the canonical
 * content with the Ed25519 key it publishes in the roster, and a receiver verifies it before it stores anything. All
 * five ordering fields are inside the signature, otherwise a relay could re-stamp a valid value to change a merge.
 */
export const meshSettingSchema = z.object({
    key: z.string().min(1).max(128),
    /** 64 KiB: the largest setting is a doors plan, and a peer must not be able to push more than that into a store. */
    value: z.string().max(65_536),
    /** The wall-clock part of the writer's hybrid logical clock (epoch ms). */
    updatedAt: z.number().int().nonnegative(),
    /** The counter part of the same clock: two writes in one millisecond are ordered by it, never tied. */
    counter: z.number().int().nonnegative().default(0),
    /** The per-key revision this value was written at. Zero on a row that predates compare-and-set. */
    revision: z.number().int().nonnegative().default(0),
    /** The node that signed the value (and, with compare-and-set, produced the revision). */
    writer: z.string().max(256).default(''),
    /** Ed25519 signature over the canonical content, base64url. Empty only for an unsigned legacy row. */
    signature: z.string().max(512).default(''),
})

export type MeshSetting = z.infer<typeof meshSettingSchema>

/**
 * A compare-and-set write (NET-049). `expectedRevision` is the revision the writer read: `null` means "the key must not
 * exist yet", a number means "the current value must be exactly this revision". A stale expectation is refused, and the
 * refusal carries the value that was there instead.
 */
export const meshSettingInput = z.object({
    key: z.string().min(1).max(128),
    value: z.string().max(65_536),
    expectedRevision: z.number().int().nonnegative().nullable().optional(),
})

/** Whether the write landed. On a refusal, `current` is the value the caller's expectation missed (null when absent). */
export const meshSettingWriteResult = z.discriminatedUnion('applied', [
    z.object({ applied: z.literal(true), setting: meshSettingSchema }),
    z.object({
        applied: z.literal(false),
        current: meshSettingSchema.nullable(),
    }),
])

export type MeshSettingWriteResult = z.infer<typeof meshSettingWriteResult>

const meshSettingOps = standard.zod(meshSettingSchema, 'meshSetting')

/** Publish one setting into the local agent; gossip carries it to the rest of the swarm. */
export const meshSettingContract = meshSettingOps
    .create()
    .path('/setting')
    .input((b) => b.body(meshSettingInput))
    .output(meshSettingWriteResult)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
