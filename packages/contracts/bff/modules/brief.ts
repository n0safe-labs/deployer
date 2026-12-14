import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Operator brief — "what changed since I was last here" (E05).
 *
 * One read over four stores (deployments, project activity, attention
 * items) plus the caller's own persisted last-seen mark. The window is
 * `[mark.last_seen_at, now)`, computed server-side from the stored mark;
 * the client never supplies a mark, so there is nothing to forge or rewind.
 *
 * ── WHY A SECTION FAILS AS `ok: false`, NEVER AS EMPTY ──────────────────────
 * Each section is one source read. A source that could not be read answers
 * `ok: false` with the server's own `reason`, and `total: 0` means "not
 * counted", not "nothing happened" — the screen renders the reason instead
 * of a healthy-looking nothing (the Board's `notChecked` rule, per section).
 *
 * ── WHY `total` IS SEPARATE FROM `items` ────────────────────────────────────
 * `items` is capped per section (10) so a long absence cannot build an
 * unbounded payload; `total` is the real count inside the window, from a
 * `count(*)`, so the screen can say "showing 10 of 42" instead of silently
 * truncating.
 *
 * ── WHY THE FIRST VISIT IS A STATE, NOT A WINDOW ────────────────────────────
 * No stored mark means there is no earlier visit to diff against. The brief
 * answers `firstVisit: true` with `window: null` and every section carrying
 * the reason "no earlier visit recorded" — never a window from the epoch,
 * which would present the platform's whole history as "changes".
 *
 * ── WHY `ack` TAKES NO TIME FROM THE CLIENT ─────────────────────────────────
 * The mark is the server's clock at ack time, full stop. A stale tab must
 * not be able to rewind the mark (re-showing seen deltas) or fast-forward
 * it (hiding deltas that arrived while the operator was away). `ack` is the
 * only writer of the mark; `get` never writes.
 *
 * Every exported symbol is prefixed `brief…`: the BFF barrel re-exports
 * every module with `export *`.
 */

/** The half-open window a brief covers: `[from, to)`, server timestamps. */
export const briefWindowSchema = z.object({
    from: z.string(),
    to: z.string(),
})
export type BriefWindow = z.output<typeof briefWindowSchema>

/** How a delta reads at a glance: something went well, badly, or neither. */
export const briefToneSchema = z.enum(['good', 'bad', 'neutral'])
export type BriefTone = z.output<typeof briefToneSchema>

/**
 * One change inside the window. `kind` is open text (a deployment status, an
 * activity kind, an attention kind) — the vocabulary belongs to the source
 * store, and an unknown kind still renders. Every `at` is a server timestamp
 * inside the window; nothing here is invented client-side.
 */
export const briefDeltaSchema = z.object({
    id: z.string(),
    /** Open kind string from the source (`success`, `service_created`, …). */
    kind: z.string(),
    title: z.string(),
    detail: z.string().nullable(),
    /** The server timestamp that puts this delta inside the window. */
    at: z.string(),
    /** A dashboard route where the operator acts on it; null when there is none. */
    to: z.string().nullable(),
    tone: briefToneSchema,
})
export type BriefDelta = z.output<typeof briefDeltaSchema>

/** The brief's five sections, in the order the board renders them. */
export const briefSectionKeySchema = z.enum([
    'deployments',
    'services',
    'faults',
    'config',
    'members',
])
export type BriefSectionKey = z.output<typeof briefSectionKeySchema>

/**
 * One section of the brief. `total` is the real count inside the window (it
 * can exceed the capped `items`); `ok: false` + `reason` when that source
 * could not be read — never render it as empty.
 */
export const briefSectionSchema = z.object({
    key: briefSectionKeySchema,
    title: z.string(),
    items: z.array(briefDeltaSchema),
    total: z.number().int().min(0),
    ok: z.boolean(),
    reason: z.string().nullable(),
})
export type BriefSection = z.output<typeof briefSectionSchema>

/**
 * The whole brief. `empty` means every section was read successfully and
 * counted zero — an honest "nothing changed", distinct from a first visit
 * (`window: null`) and from a partial failure (some section `ok: false`).
 */
export const briefSchema = z.object({
    window: briefWindowSchema.nullable(),
    firstVisit: z.boolean(),
    sections: z.array(briefSectionSchema),
    empty: z.boolean(),
    generatedAt: z.string(),
})
export type Brief = z.output<typeof briefSchema>

const briefOps = standard.zod(briefSchema, 'brief')

/** GET /brief — the deltas since the caller's stored last-seen mark. */
export const briefGetContract = briefOps
    .list()
    .path('/brief')
    // A required (empty) query keeps the procedure's initial context an object,
    // not `undefined`: `accessSelf` is typed against the input object, and an
    // optional input makes the dependency middleware's type unassignable
    // (the inbox bell's precedent).
    .input((b) => b.query(z.object({})))
    .output(briefSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** The ack answer: the server timestamp the mark now holds. */
export const briefAckSchema = z.object({ seenAt: z.string() })
export type BriefAck = z.output<typeof briefAckSchema>

const briefAckOps = standard.zod(briefAckSchema, 'briefAck')

/**
 * POST /brief/ack — advance the caller's mark to the server's now. The body
 * is empty by design: no client time is accepted, so a stale client cannot
 * rewind or fast-forward the mark.
 */
export const briefAckContract = briefAckOps
    .create()
    .path('/brief/ack')
    .input((b) => b.body(z.object({})))
    .output(briefAckSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const briefContract = oc.router({
    get: briefGetContract,
    ack: briefAckContract,
})
