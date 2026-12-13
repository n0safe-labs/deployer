import z from 'zod/v4'

import {
    standard,
    standardDomainErrorContracts,
    standardDomainErrorPayloadSchema,
    type ErrorDefinitionBuilder,
} from '@deployer/orpc-utils'

/**
 * PROJECT ACTIVITY AND WATCHES (D05).
 *
 * The activity feed (migration 0192) is append-only: owning services write
 * through `activity.record`, screens read through `activity.list`. Watches
 * (migration 0193) live in this module because their delivery fan-out keys
 * off the same activity write.
 *
 * ── WHY `kind` IS A BOUNDED STRING, NOT AN ENUM ─────────────────────────────
 * The DB column is open text (see the schema header): a new wave's kind must
 * be recordable without a migration landing first. The contract is the
 * validator — shape only (trimmed, 1..100) — and
 * `projectActivityKinds` below is the documented vocabulary writers use
 * today. A kind outside the list is accepted and still renders from its
 * stored label/href.
 *
 * ── WHY `record` IS NOT FOR BROWSERS ────────────────────────────────────────
 * `activity.record` is the internal writer door the owning services call
 * (deployment lifecycle, membership, comments). It trusts the caller's
 * `actorId`/`actorKind` because the caller is another tier, not a browser;
 * the BFF contract deliberately has no `record` procedure. The one invariant
 * it still enforces is the DB's: a `user` act names the user.
 *
 * ── WHY THE WATCH INPUTS NAME A TRIPLE, NOT A SUBSCRIPTION ID ───────────────
 * `watch`/`unwatch` take `{projectId?, resourceKind, resourceId}` /
 * `{resourceKind, resourceId}`: the triple is the unique key (migration
 * 0193), so `watch` is naturally idempotent (it returns the existing row)
 * and `unwatch` needs no id round-trip. The caller is never an input — the
 * server derives the user from the caller, so nobody can watch or unwatch
 * on another person's behalf.
 */

/** The documented kind vocabulary (see header; not an enum in the contract). */
export const projectActivityKinds = [
    'deployment_started',
    'deployment_finished',
    'service_created',
    'service_deleted',
    'config_applied',
    'member_added',
    'comment_posted',
    'release_created',
] as const
export type ProjectActivityKind = (typeof projectActivityKinds)[number]

/** A kind, as written: trimmed, bounded, vocabulary open (see header). */
export const projectActivityKindSchema = z.string().trim().min(1).max(100)
export type ProjectActivityKindInput = z.output<
    typeof projectActivityKindSchema
>

/** What a feed entry points at. Closed vocabulary, checked in the DB. */
export const projectActivityResourceKindSchema = z.enum([
    'project',
    'service',
    'release',
    'incident',
    'deployment',
    'environment',
])
export type ProjectActivityResourceKind = z.output<
    typeof projectActivityResourceKindSchema
>

/** Who acted: a person, or the platform itself. */
export const projectActivityActorKindSchema = z.enum(['user', 'system'])
export type ProjectActivityActorKind = z.output<
    typeof projectActivityActorKindSchema
>

/** The stable dashboard link a feed entry opens; stored at write time. */
export const projectActivityHrefSchema = z.string().trim().min(1).max(2000)

/** Writer facts behind the feed line; a JSON object, bounded by the DB jsonb. */
export const projectActivityMetadataSchema = z.record(z.string(), z.unknown())

/**
 * One feed entry as read back. `actorId` is null for a `system` row (and
 * after the actor's account was deleted); `metadata` is writer-private and
 * intentionally not read back here.
 */
export const projectActivityEventSchema = z.object({
    id: z.uuid(),
    projectId: z.uuid(),
    kind: z.string(),
    /** Null for `system` rows and deleted accounts. */
    actorId: z.string().nullable(),
    actorKind: projectActivityActorKindSchema,
    resourceKind: projectActivityResourceKindSchema,
    resourceId: z.string(),
    resourceLabel: z.string().nullable(),
    href: z.string(),
    detail: z.string().nullable(),
    createdAt: z.string(),
})
export type ProjectActivityEvent = z.output<typeof projectActivityEventSchema>

/** The flat paged shape `activity.list` returns. */
export const projectActivityPageSchema = z.object({
    items: z.array(projectActivityEventSchema),
    total: z.number().int().min(0),
    page: z.number().int().min(1),
    pageSize: z.number().int().min(1),
})
export type ProjectActivityPage = z.output<typeof projectActivityPageSchema>

/**
 * `activity.list` input. All filters are optional and ANDed server-side
 * before paginating, so `total` describes the filtered set. Newest first.
 */
export const projectActivityListInputSchema = z
    .object({
        projectId: z.uuid(),
        kinds: z.array(projectActivityKindSchema).max(20).optional(),
        actorId: z.string().min(1).max(200).optional(),
        from: z.iso.datetime().optional(),
        to: z.iso.datetime().optional(),
        page: z.coerce.number().int().min(1).default(1),
        pageSize: z.coerce.number().int().min(1).max(100).default(20),
    })
    .strict()
export type ProjectActivityListInput = z.output<
    typeof projectActivityListInputSchema
>

/**
 * `activity.record` input — the internal writer door (see header). A `user`
 * act must name `actorId` (mirrors the DB check); a `system` act may omit it
 * (or send null).
 */
export const projectActivityRecordInputSchema = z
    .object({
        projectId: z.uuid(),
        actorId: z.string().min(1).max(200).nullable().optional(),
        actorKind: projectActivityActorKindSchema,
        kind: projectActivityKindSchema,
        resourceKind: projectActivityResourceKindSchema,
        resourceId: z.string().min(1).max(300),
        resourceLabel: z.string().trim().min(1).max(300).nullable().optional(),
        href: projectActivityHrefSchema,
        detail: z.string().trim().min(1).max(1000).nullable().optional(),
        metadata: projectActivityMetadataSchema.optional(),
    })
    .strict()
    .superRefine((input, ctx) => {
        if (input.actorKind === 'user' && !input.actorId) {
            ctx.addIssue({
                code: 'custom',
                path: ['actorId'],
                message: 'actorId is required when actorKind is user',
            })
        }
    })
export type ProjectActivityRecordInput = z.output<
    typeof projectActivityRecordInputSchema
>

/** `activity.record` output: the written row's id. */
export const projectActivityRecordedSchema = z.object({ id: z.uuid() })
export type ProjectActivityRecorded = z.output<
    typeof projectActivityRecordedSchema
>

// ── Watches ─────────────────────────────────────────────────────────────────

/** What can be watched; a watched service belongs to its project. */
export const watchResourceKindSchema = z.enum(['project', 'service'])
export type WatchResourceKind = z.output<typeof watchResourceKindSchema>

/** One watch subscription, the caller's own. */
export const watchSubscriptionSchema = z.object({
    id: z.uuid(),
    projectId: z.uuid(),
    resourceKind: watchResourceKindSchema,
    resourceId: z.string(),
    createdAt: z.string(),
})
export type WatchSubscription = z.output<typeof watchSubscriptionSchema>

/**
 * `watches.list` input. The user is derived from the caller, never supplied;
 * `projectId` optionally narrows to one project's watches.
 */
export const watchListInputSchema = z
    .object({
        projectId: z.uuid().optional(),
    })
    .strict()
export type WatchListInput = z.output<typeof watchListInputSchema>

/** `watches.list` output: the caller's subscriptions, newest first. */
export const watchListSchema = z.object({
    items: z.array(watchSubscriptionSchema),
    total: z.number().int().min(0),
})
export type WatchList = z.output<typeof watchListSchema>

/**
 * `watches.watch` input. For `resourceKind: 'project'` the watched project
 * is `projectId` itself, so `resourceId` must equal it (refined here, and
 * re-checked server-side). Watching again is idempotent: the existing row
 * is returned.
 */
export const watchWatchInputSchema = z
    .object({
        projectId: z.uuid(),
        resourceKind: watchResourceKindSchema,
        resourceId: z.string().min(1).max(300),
    })
    .strict()
    .superRefine((input, ctx) => {
        if (
            input.resourceKind === 'project' &&
            input.resourceId !== input.projectId
        ) {
            ctx.addIssue({
                code: 'custom',
                path: ['resourceId'],
                message:
                    'for a watched project, resourceId must equal projectId',
            })
        }
    })
export type WatchWatchInput = z.output<typeof watchWatchInputSchema>

/** `watches.watch` output: the (new or existing) subscription. */
export const watchWatchOutputSchema = z.object({
    subscription: watchSubscriptionSchema,
})
export type WatchWatchOutput = z.output<typeof watchWatchOutputSchema>

/**
 * `watches.unwatch` input: the same triple `watch` created the row with
 * (projectId is not needed — (resourceKind, resourceId) is unique per user).
 * Unwatching a thing not watched is `{ok: true}`: the desired state holds.
 */
export const watchUnwatchInputSchema = z
    .object({
        resourceKind: watchResourceKindSchema,
        resourceId: z.string().min(1).max(300),
    })
    .strict()
export type WatchUnwatchInput = z.output<typeof watchUnwatchInputSchema>

export const watchAckSchema = z.object({ ok: z.boolean() })
export type WatchAck = z.output<typeof watchAckSchema>

/**
 * The `watch_not_visible` refusal payload: the standard payload narrowed to
 * the literal code, plus the target named so a screen can say WHICH thing
 * was refused (a project the caller cannot read, or a service outside it).
 */
export const watchNotVisibleDataSchema =
    standardDomainErrorPayloadSchema.extend({
        code: z.literal('watch_not_visible'),
        projectId: z.uuid(),
        resourceKind: watchResourceKindSchema,
        resourceId: z.string(),
    })
export type WatchNotVisibleData = z.output<typeof watchNotVisibleDataSchema>

/**
 * The watch error set: the standard product-domain errors, plus the typed
 * `watch_not_visible` refusal (403 — visible existence is not leaked: the
 * caller learns only that THIS watch cannot be created).
 */
export function watchDomainErrorContracts(
    e: (code?: string) => ErrorDefinitionBuilder
) {
    return [
        ...standardDomainErrorContracts(e),
        e()
            .code('WATCH_NOT_VISIBLE')
            .message('The resource is not visible to the caller')
            .status(403)
            .data(watchNotVisibleDataSchema),
    ] as const
}

export const projectActivityOps = standard.zod(
    projectActivityEventSchema,
    'projectActivityEvent'
)
export const projectActivityPageOps = standard.zod(
    projectActivityPageSchema,
    'projectActivityPage'
)
export const projectActivityRecordedOps = standard.zod(
    projectActivityRecordedSchema,
    'projectActivityRecorded'
)
export const watchSubscriptionOps = standard.zod(
    watchSubscriptionSchema,
    'watchSubscription'
)
export const watchListOps = standard.zod(watchListSchema, 'watchList')
export const watchWatchOps = standard.zod(watchWatchOutputSchema, 'watchWatch')
export const watchAckOps = standard.zod(watchAckSchema, 'watchAck')
