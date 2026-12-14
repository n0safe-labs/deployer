import { oc } from '@orpc/contract'
import z from 'zod/v4'

import {
    projectActivityListInputSchema,
    projectActivityEventSchema,
    watchDomainErrorContracts,
    watchListInputSchema,
    watchSubscriptionSchema,
    watchUnwatchInputSchema,
    watchWatchInputSchema,
    watchWatchOutputSchema,
} from '@deployer/project-contracts/modules/activity/index'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Activity — the browser's view of the project feed and watches (D05).
 *
 * The project tier owns the feed rows and the subscriptions; this surface
 * mirrors its reads and watch writes, adding display facts a screen needs:
 *
 * ── WHY `actorName`/`isOwn` ARE BFF FACTS ───────────────────────────────────
 * The project tier returns `actorId`; a screen renders a person. The BFF
 * resolves the display name (null for a `system` row, a deleted account, or
 * a profile it could not resolve — never an invented name) and says whether
 * the actor is the caller, so a feed can render "you deployed …" without a
 * second derivation of the same fact.
 *
 * ── WHY THERE IS NO `record` HERE ───────────────────────────────────────────
 * `activity.record` is the tier-to-tier writer door. Forwarding it to the
 * browser would let any caller forge feed entries under any actor. The BFF
 * exposes `list` and the caller's own watches only.
 *
 * ── WHY A WATCH CARRIES `resourceLabel` ─────────────────────────────────────
 * A watch list renders names, not ids. The project tier's row is ids by
 * design; the BFF enriches the label from the project/service it can see
 * (null when the resource is gone or not visible — the subscription itself
 * still lists).
 *
 * Every symbol is prefixed `bffActivity…`/`bffWatch…` (see `comments.ts`).
 */

/** One feed entry as the browser renders it. */
export const bffActivityEventSchema = projectActivityEventSchema.extend({
    /** Display name; null for system rows, deleted accounts, unresolved profiles. */
    actorName: z.string().nullable(),
    /** True when the caller is the actor. */
    isOwn: z.boolean(),
})
export type BffActivityEvent = z.output<typeof bffActivityEventSchema>

/** The feed page: owner's paged shape with the browser's row type. */
export const bffActivityPageSchema = z.object({
    items: z.array(bffActivityEventSchema),
    total: z.number().int().min(0),
    page: z.number().int().min(1),
    pageSize: z.number().int().min(1),
})
export type BffActivityPage = z.output<typeof bffActivityPageSchema>

/** One subscription as the browser renders it, label included. */
export const bffWatchSubscriptionSchema = watchSubscriptionSchema.extend({
    /** Watched thing's display name; null when gone or not visible. */
    resourceLabel: z.string().nullable(),
})
export type BffWatchSubscription = z.output<typeof bffWatchSubscriptionSchema>

/** The caller's watches, newest first, labels included. */
export const bffWatchListSchema = z.object({
    items: z.array(bffWatchSubscriptionSchema),
    total: z.number().int().min(0),
})
export type BffWatchList = z.output<typeof bffWatchListSchema>

const bffActivityPageOps = standard.zod(
    bffActivityPageSchema,
    'bffActivityPage'
)
const bffWatchListOps = standard.zod(bffWatchListSchema, 'bffWatchList')
const bffWatchWatchOps = standard.zod(watchWatchOutputSchema, 'bffWatchWatch')
const bffWatchAckOps = standard.zod(
    z.object({ ok: z.boolean() }),
    'bffWatchAck'
)

/** GET /activity — one project's feed, newest first. */
export const bffActivityListContract = bffActivityPageOps
    .list()
    .path('/activity')
    .input((b) => b.query(projectActivityListInputSchema))
    .output(bffActivityPageSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** GET /watches — the caller's subscriptions (user derived from caller). */
export const bffWatchesListContract = bffWatchListOps
    .list()
    .path('/watches')
    .input((b) => b.query(watchListInputSchema))
    .output(bffWatchListSchema)
    .errors((e) => watchDomainErrorContracts(e))
    .build()

/**
 * POST /watches — watch a project/service (idempotent). Output is the
 * owner's subscription shape (no label enrichment needed on a fresh row;
 * the list read carries labels).
 */
export const bffWatchesWatchContract = bffWatchWatchOps
    .create()
    .path('/watches')
    .input((b) => b.body(watchWatchInputSchema))
    .output(watchWatchOutputSchema)
    .errors((e) => watchDomainErrorContracts(e))
    .build()

/** POST /watches/unwatch — remove by (resourceKind, resourceId) triple. */
export const bffWatchesUnwatchContract = bffWatchAckOps
    .create()
    .path('/watches/unwatch')
    .input((b) => b.body(watchUnwatchInputSchema))
    .output(z.object({ ok: z.boolean() }))
    .errors((e) => watchDomainErrorContracts(e))
    .build()

export const bffWatchesContract = oc.router({
    list: bffWatchesListContract,
    watch: bffWatchesWatchContract,
    unwatch: bffWatchesUnwatchContract,
})

export const bffActivityContract = oc.router({
    list: bffActivityListContract,
    watches: bffWatchesContract,
})
