import z from 'zod/v4'

import {
    standard,
    standardDomainErrorContracts,
    standardDomainErrorPayloadSchema,
    type ErrorDefinitionBuilder,
} from '@deployer/orpc-utils'

/**
 * RESOURCE COMMENTS (D05).
 *
 * A comment hangs off exactly one resource: a project, a service, a release,
 * or an incident. The project tier owns the rows (migration 0191) and this
 * contract is the only surface that reads or writes them.
 *
 * ── WHY `projectId` IS NULL ONLY FOR INCIDENTS ──────────────────────────────
 * An incident can exist with no project; its discussion must not need a fake
 * project row. The DB enforces the same rule
 * (`resource_comments_project_required_check`), and the input schemas refine
 * it here so a project-less service/release/project comment is a 400 at the
 * boundary, not a constraint error. When `projectId` is present it is the
 * permission boundary the server checks (`read` access for list, membership
 * for mentions); when it is absent (incident only) visibility is the
 * incident's own, resolved by the server.
 *
 * ── MENTION SEMANTICS (the writer's contract) ───────────────────────────────
 * A mention is a user id named two ways, which the server UNIONS:
 *   1. an `@<userId>` token in the body (see `parseResourceCommentMentionIds`),
 *   2. an id in the explicit `mentionUserIds` array.
 * Every id in the union must belong to a project member (or, for a
 * project-less incident, to a user the caller may mention — the server's
 * visibility rule). An unknown or non-member id — from EITHER source — is the
 * typed `COMMENT_MENTION_UNKNOWN` error below; it is never silently dropped,
 * because a dropped mention is a notification somebody believes was sent.
 * The resolved set is stored as mention rows at write time (migration 0191),
 * and `mentionUserIds` on the output is that stored set, in write order.
 *
 * ── WHY THE AUTHOR IS A NULLABLE OBJECT ─────────────────────────────────────
 * `author_id` is SET NULL when the account is deleted: the comment survives
 * its author. `author: null` is exactly that case; a screen renders it as a
 * departed member instead of inventing a name.
 */

/** The resources a comment can hang off. Mirrors the DB check in 0191. */
export const resourceCommentKindSchema = z.enum([
    'project',
    'service',
    'release',
    'incident',
])
export type ResourceCommentKind = z.output<typeof resourceCommentKindSchema>

/**
 * One comment body: trimmed, 1..4000 chars. The DB check
 * (`length(body) <= 4000 and length(trim(body)) > 0`) is the floor under this;
 * writers store the parsed (trimmed) value.
 */
export const resourceCommentBodySchema = z.string().trim().min(1).max(4000)
export type ResourceCommentBody = z.output<typeof resourceCommentBodySchema>

/**
 * The `@<userId>` token grammar. A token starts at the beginning of the body
 * or after whitespace (so `mail@host` is not a mention), and the id is
 * `[A-Za-z0-9][A-Za-z0-9_-]*`. The UI inserts tokens in exactly this shape;
 * free-typed `@some display name` is prose, not a mention.
 */
export const resourceCommentMentionTokenPattern =
    /(?:^|\s)@([A-Za-z0-9][A-Za-z0-9_-]*)/g

/**
 * The user ids named by `@tokens` in `body`, deduplicated, in first-use
 * order. This is the one parser the writer and the tests share: the stored
 * mention rows are always this set unioned with `mentionUserIds`.
 */
export function parseResourceCommentMentionIds(body: string): string[] {
    const ids: string[] = []
    const seen = new Set<string>()
    for (const match of body.matchAll(resourceCommentMentionTokenPattern)) {
        const id = match[1]
        if (id !== undefined && !seen.has(id)) {
            seen.add(id)
            ids.push(id)
        }
    }
    return ids
}

/** One explicit mention id, as the client sends it. */
export const resourceCommentMentionUserIdSchema = z.string().min(1).max(200)

/** The author, as the membership read sees a person: id, name, email. */
export const resourceCommentAuthorSchema = z.object({
    id: z.string(),
    name: z.string(),
    email: z.string(),
})
export type ResourceCommentAuthor = z.output<typeof resourceCommentAuthorSchema>

/**
 * One comment as read back. `projectId` is null only for an incident with no
 * project. Soft-deleted comments never appear here (the server filters
 * `deletedAt IS NULL`); `editedAt` is null until the first edit.
 */
export const resourceCommentSchema = z.object({
    id: z.uuid(),
    projectId: z.uuid().nullable(),
    resourceKind: resourceCommentKindSchema,
    resourceId: z.string(),
    /** Null when the author account was deleted (see header). */
    author: resourceCommentAuthorSchema.nullable(),
    /** The stored mention set (resolved at write time), in write order. */
    mentionUserIds: z.array(z.string()),
    body: z.string(),
    createdAt: z.string(),
    updatedAt: z.string(),
    editedAt: z.string().nullable(),
})
export type ResourceComment = z.output<typeof resourceCommentSchema>

/** One prior body. Revisions hold the body BEFORE an edit, oldest first. */
export const resourceCommentRevisionSchema = z.object({
    id: z.uuid(),
    commentId: z.uuid(),
    body: z.string(),
    /** Who made the replacing edit; null if that account was deleted. */
    editedBy: z.string().nullable(),
    createdAt: z.string(),
})
export type ResourceCommentRevision = z.output<
    typeof resourceCommentRevisionSchema
>

/** Shared pagination grammar for the two paged reads in this module. */
export const resourceCommentPageInputSchema = z
    .object({
        page: z.coerce.number().int().min(1).default(1),
        pageSize: z.coerce.number().int().min(1).max(100).default(20),
    })
    .strict()

/** The flat paged shape both comment reads return. */
export const resourceCommentPageSchema = z.object({
    items: z.array(resourceCommentSchema),
    total: z.number().int().min(0),
    page: z.number().int().min(1),
    pageSize: z.number().int().min(1),
})
export type ResourceCommentPage = z.output<typeof resourceCommentPageSchema>

/**
 * Rejects a project-less non-incident target at the boundary. Mirrors the DB
 * check so the failure is a typed 400 naming the field, not a 500 from a
 * constraint.
 */
function refineResourceCommentTarget(
    input: { projectId?: string | null; resourceKind: ResourceCommentKind },
    ctx: z.RefinementCtx
) {
    if (input.resourceKind !== 'incident' && !input.projectId) {
        ctx.addIssue({
            code: 'custom',
            path: ['projectId'],
            message: 'projectId is required unless resourceKind is incident',
        })
    }
}

/**
 * `comments.list` input. `projectId` is optional only because an incident
 * thread may have none; for every other kind the refine above requires it.
 * Reads are oldest-first (a thread), soft-deleted rows excluded, server-side.
 */
export const resourceCommentListInputSchema = z
    .object({
        projectId: z.uuid().nullable().optional(),
        resourceKind: resourceCommentKindSchema,
        resourceId: z.string().min(1).max(300),
        page: z.coerce.number().int().min(1).default(1),
        pageSize: z.coerce.number().int().min(1).max(100).default(20),
    })
    .strict()
    .superRefine(refineResourceCommentTarget)
export type ResourceCommentListInput = z.output<
    typeof resourceCommentListInputSchema
>

/**
 * `comments.create` input. `mentionUserIds` is optional; the stored set is
 * its union with the body's `@tokens` (see the header). Bounded at 50 so one
 * comment cannot notify a whole organisation.
 */
export const resourceCommentCreateInputSchema = z
    .object({
        projectId: z.uuid().nullable().optional(),
        resourceKind: resourceCommentKindSchema,
        resourceId: z.string().min(1).max(300),
        body: resourceCommentBodySchema,
        mentionUserIds: z
            .array(resourceCommentMentionUserIdSchema)
            .max(50)
            .optional(),
    })
    .strict()
    .superRefine(refineResourceCommentTarget)
export type ResourceCommentCreateInput = z.output<
    typeof resourceCommentCreateInputSchema
>

/**
 * `comments.update` input. Author-only (enforced server-side). Mentions are
 * REPLACED by union(parsed body tokens, `mentionUserIds` ?? []): omitting the
 * array means "nobody extra", so an editor that keeps an `@token` in the body
 * keeps that mention, and removing the token removes the mention.
 */
export const resourceCommentUpdateInputSchema = z
    .object({
        body: resourceCommentBodySchema,
        mentionUserIds: z
            .array(resourceCommentMentionUserIdSchema)
            .max(50)
            .optional(),
    })
    .strict()
export type ResourceCommentUpdateInput = z.output<
    typeof resourceCommentUpdateInputSchema
>

/** `comments.remove` output: the soft-delete stamp the row now carries. */
export const resourceCommentRemovedSchema = z.object({
    commentId: z.uuid(),
    deletedAt: z.string(),
})
export type ResourceCommentRemoved = z.output<
    typeof resourceCommentRemovedSchema
>

/** `comments.history` output: every prior body, oldest first. */
export const resourceCommentHistorySchema = z.object({
    commentId: z.uuid(),
    items: z.array(resourceCommentRevisionSchema),
})
export type ResourceCommentHistory = z.output<
    typeof resourceCommentHistorySchema
>

/**
 * The `comment_mention_unknown` refusal payload: the standard domain payload
 * with its `code` narrowed to the literal and the offending ids named, so a
 * screen can highlight exactly which mention failed instead of a bare 422.
 */
export const resourceCommentMentionUnknownDataSchema =
    standardDomainErrorPayloadSchema.extend({
        code: z.literal('comment_mention_unknown'),
        /** Every mentioned id that is not a member (from tokens AND the array). */
        mentionUserIds: z.array(z.string()),
    })
export type ResourceCommentMentionUnknownData = z.output<
    typeof resourceCommentMentionUnknownDataSchema
>

/**
 * The comments error set: the standard product-domain errors, plus the one
 * typed refusal this contract invents. Status 422: the request is well-formed
 * but names people who cannot be mentioned.
 */
export function resourceCommentDomainErrorContracts(
    e: (code?: string) => ErrorDefinitionBuilder
) {
    return [
        ...standardDomainErrorContracts(e),
        e()
            .code('COMMENT_MENTION_UNKNOWN')
            .message('A mentioned user is not a member')
            .status(422)
            .data(resourceCommentMentionUnknownDataSchema),
    ] as const
}

export const resourceCommentOps = standard.zod(
    resourceCommentSchema,
    'resourceComment'
)
export const resourceCommentPageOps = standard.zod(
    resourceCommentPageSchema,
    'resourceCommentPage'
)
export const resourceCommentRemovedOps = standard.zod(
    resourceCommentRemovedSchema,
    'resourceCommentRemoved'
)
export const resourceCommentHistoryOps = standard.zod(
    resourceCommentHistorySchema,
    'resourceCommentHistory'
)
