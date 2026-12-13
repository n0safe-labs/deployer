import { sql } from 'drizzle-orm'
import {
    check,
    index,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

import { user } from '../identity/auth'
import { organization } from '../identity/organization'

import { projects } from './deployment'

/**
 * RESOURCE COMMENTS AND THEIR MENTIONS (D05, migration 0191).
 *
 * ── WHY ONE TABLE FOR FOUR RESOURCE KINDS ───────────────────────────────────
 * A comment is the same fact whatever it hangs off: text, an author, a
 * timestamp and the thing it discusses. Four per-kind tables would duplicate
 * the list/edit/delete/mention machinery four times and make a cross-resource
 * "my mentions" read a UNION. `resource_kind` + `resource_id` (text) is the
 * polymorphic pointer; the kind check below is the closed vocabulary.
 *
 * ── WHY `project_id` IS NULLABLE, WITH A CHECK ──────────────────────────────
 * An incident can exist with no project (a node or platform incident), and its
 * discussion must not need a fake project row. So `project_id` is nullable
 * ONLY for that case: the check requires a project for every other kind.
 * Permission-checked reads key off this column when present (project
 * membership) and off the incident's own visibility when it is not.
 *
 * ── WHY `resource_id` IS TEXT, NOT A FOREIGN KEY ────────────────────────────
 * The pointed-at row is owned by another domain (service, release, incident)
 * and, for incidents, outlives the comment's project. A hard FK would cascade
 * away the discussion when the resource is deleted and would need one
 * migration per new kind. The contract validates that the resource exists and
 * is visible to the caller at write/read time; the row stays as history.
 *
 * ── WHY MENTIONS ARE ROWS, NOT PARSED FROM THE BODY ─────────────────────────
 * The body is prose a person wrote; re-parsing `@tokens` on every read would
 * make a mention appear and disappear as people rename, join or leave, and
 * would notify on every re-render. The writer resolves the tokens (and the
 * explicit `mentionUserIds`) against membership ONCE, at write time, and
 * stores one row per mentioned user. Reads, notifications and "mentioned in"
 * queries are then plain joins over rows whose meaning cannot drift.
 *
 * ── WHY EDIT HISTORY APPENDS THE PRIOR BODY ─────────────────────────────────
 * `resource_comment_revisions` is append-only evidence: on every edit the
 * writer inserts the PREVIOUS body (with the editor) before updating the
 * comment row, so the current body plus the revisions reconstruct the whole
 * history. A revision row never holds the new body — that is the comment's.
 *
 * ── WHY `author_id` IS SET NULL ─────────────────────────────────────────────
 * A deleted author must not delete the conversation others replied in; the
 * comment survives with a null author (rendered as a departed member).
 *
 * ── TIMESTAMPS ──────────────────────────────────────────────────────────────
 * Plain `timestamp` (no time zone) with a JS default, exactly like the
 * neighbouring project tables (`projects`, `variable_groups`): this wave's
 * tables follow that convention, not the timestamptz the platform tables use.
 */

/** The resources a comment can hang off. Closed vocabulary, checked in the DB. */
export const resourceCommentKinds = [
    'project',
    'service',
    'release',
    'incident',
] as const
export type ResourceCommentKind = (typeof resourceCommentKinds)[number]

export const resourceComments = pgTable(
    'resource_comments',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** Tenant boundary. `project_id` may be null (incident), so stamp it. */
        organizationId: text('organization_id')
            .notNull()
            .references(() => organization.id, { onDelete: 'restrict' }),
        /**
         * Owning project; NULL only for an incident with no project (check
         * below). Cascade: deleting the project deletes its discussion.
         */
        projectId: uuid('project_id').references(() => projects.id, {
            onDelete: 'cascade',
        }),
        resourceKind: text('resource_kind')
            .$type<ResourceCommentKind>()
            .notNull(),
        /** Subject id as text: a uuid for project/service/release, an incident id otherwise. */
        resourceId: text('resource_id').notNull(),
        /** Null only after the author account was deleted (`set null`). */
        authorId: text('author_id').references(() => user.id, {
            onDelete: 'set null',
        }),
        /** Bounded in the DB too: the contract trims to 1..4000, this is the floor. */
        body: text('body').notNull(),
        createdAt: timestamp('created_at')
            .$defaultFn(() => new Date())
            .notNull(),
        updatedAt: timestamp('updated_at')
            .$defaultFn(() => new Date())
            .notNull(),
        /** Set on the first edit; null while the comment is as written. */
        editedAt: timestamp('edited_at'),
        /** Soft delete: the row (and its history) survives removal from reads. */
        deletedAt: timestamp('deleted_at'),
    },
    (table) => [
        check(
            'resource_comments_resource_kind_check',
            sql`${table.resourceKind} in ('project', 'service', 'release', 'incident')`
        ),
        // A project is required for everything except a project-less incident.
        check(
            'resource_comments_project_required_check',
            sql`${table.resourceKind} = 'incident' or ${table.projectId} is not null`
        ),
        check(
            'resource_comments_body_check',
            sql`length(${table.body}) <= 4000 and length(trim(${table.body})) > 0`
        ),
        // The project-scoped thread read: one resource's comments, oldest first.
        index('resource_comments_project_resource_idx').on(
            table.projectId,
            table.resourceKind,
            table.resourceId,
            table.createdAt
        ),
        // The incident path has no project to key on, so the same read works
        // straight off the polymorphic pointer.
        index('resource_comments_resource_idx').on(
            table.resourceKind,
            table.resourceId,
            table.createdAt
        ),
    ]
)

/**
 * One row per (comment, mentioned user), written at comment-write time.
 *
 * ── WHY THE WRITER RESOLVES, NOT THE READER ──────────────────────────────────
 * Resolving `@userId` tokens and `mentionUserIds` against the project's
 * membership at write time is what makes an unknown or non-member mention a
 * typed refusal instead of a silent no-op, and makes the stored set stable
 * when membership later changes. A reader never re-derives it from the body.
 */
export const resourceCommentMentions = pgTable(
    'resource_comment_mentions',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        commentId: uuid('comment_id')
            .notNull()
            .references(() => resourceComments.id, { onDelete: 'cascade' }),
        /** Cascade: a deleted account takes its mention rows with it. */
        userId: text('user_id')
            .notNull()
            .references(() => user.id, { onDelete: 'cascade' }),
        /** Tenant boundary, stamped from the comment (its project may be null). */
        organizationId: text('organization_id')
            .notNull()
            .references(() => organization.id, { onDelete: 'restrict' }),
        createdAt: timestamp('created_at')
            .$defaultFn(() => new Date())
            .notNull(),
    },
    (table) => [
        // One mention per person per comment, however the token was spelled.
        uniqueIndex('resource_comment_mentions_comment_user_uidx').on(
            table.commentId,
            table.userId
        ),
        // "Comments mentioning me" reads one person's rows.
        index('resource_comment_mentions_user_idx').on(table.userId),
    ]
)

/**
 * The prior body of an edited comment; see the file header.
 *
 * The writer appends the PREVIOUS body (and who replaced it) in the same
 * transaction as the edit, so `comments.history` is a plain ordered read and
 * a failed edit can never leave a revision without its replacement.
 */
export const resourceCommentRevisions = pgTable(
    'resource_comment_revisions',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        commentId: uuid('comment_id')
            .notNull()
            .references(() => resourceComments.id, { onDelete: 'cascade' }),
        /** The body the comment had BEFORE this edit. */
        body: text('body').notNull(),
        /** Who made the replacing edit; null if that account was deleted. */
        editedBy: text('edited_by').references(() => user.id, {
            onDelete: 'set null',
        }),
        createdAt: timestamp('created_at')
            .$defaultFn(() => new Date())
            .notNull(),
    },
    (table) => [
        index('resource_comment_revisions_comment_created_idx').on(
            table.commentId,
            table.createdAt
        ),
    ]
)

export type ResourceCommentRow = typeof resourceComments.$inferSelect
export type NewResourceCommentRow = typeof resourceComments.$inferInsert
export type ResourceCommentMentionRow =
    typeof resourceCommentMentions.$inferSelect
export type NewResourceCommentMentionRow =
    typeof resourceCommentMentions.$inferInsert
export type ResourceCommentRevisionRow =
    typeof resourceCommentRevisions.$inferSelect
export type NewResourceCommentRevisionRow =
    typeof resourceCommentRevisions.$inferInsert
