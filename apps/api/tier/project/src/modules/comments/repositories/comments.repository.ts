import { randomUUID } from 'crypto'

import { and, asc, count, eq, inArray, isNull } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { user } from '@deployer/schema/global/identity/auth'
import {
    resourceCommentMentions,
    resourceCommentRevisions,
    resourceComments,
    type ResourceCommentKind,
    type ResourceCommentRow,
} from '@deployer/schema/global/project/resource-comment'
import {
    DatabasePort,
    type DatabaseShape,
} from '@deployer/shared/core/modules/database/storage'

import { attempt } from '@/modules/project/project-effects'

import { ProjectDb } from '@project/core/database/project-db'

export type CommentAuthor = {
    readonly id: string
    readonly name: string
    readonly email: string
}

export type CommentListFilter = {
    /** Null/absent reads the project-less incident thread (`IS NULL`). */
    readonly projectId: string | null | undefined
    readonly resourceKind: ResourceCommentKind
    readonly resourceId: string
    readonly page: number
    readonly pageSize: number
}

export type CommentWithMentions = {
    readonly comment: ResourceCommentRow
    readonly mentionUserIds: readonly string[]
}

/**
 * Mention rows carry no sequence column, so write order is kept by stamping
 * each mention one millisecond after the previous: the read orders by
 * `created_at` and recovers the order the writer resolved the mentions in.
 */
const mentionRows = (
    commentId: string,
    organizationId: string,
    mentionUserIds: readonly string[],
    base: Date
) =>
    mentionUserIds.map((userId, index) => ({
        id: randomUUID(),
        commentId,
        userId,
        organizationId,
        createdAt: new Date(base.getTime() + index),
    }))

/**
 * Resource comments, their mention rows and edit revisions (D05, 0191).
 *
 * Writes that touch more than one table run in one `ProjectDb` transaction:
 * a comment and its mentions, an edit and the revision holding the PRIOR
 * body. A failed edit therefore never leaves a revision without its
 * replacement, and a comment never lands without the mention set it was
 * validated against.
 */
class CommentStoreImpl {
    /** One resource's live thread, oldest first; `total` counts the whole thread. */
    listPage(filter: CommentListFilter) {
        return Effect.gen({ self: this }, function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const conditions = [
                    eq(resourceComments.resourceKind, filter.resourceKind),
                    eq(resourceComments.resourceId, filter.resourceId),
                    isNull(resourceComments.deletedAt),
                ]
                conditions.push(
                    filter.projectId == null
                        ? isNull(resourceComments.projectId)
                        : eq(resourceComments.projectId, filter.projectId)
                )
                const where = and(...conditions)
                const [totalRow, rows] = await Promise.all([
                    db
                        .select({ value: count() })
                        .from(resourceComments)
                        .where(where),
                    db
                        .select()
                        .from(resourceComments)
                        .where(where)
                        .orderBy(asc(resourceComments.createdAt))
                        .limit(filter.pageSize)
                        .offset((filter.page - 1) * filter.pageSize),
                ])
                const mentionUserIds = await this.mentionsFor(
                    db,
                    rows.map((row) => row.id)
                )
                return {
                    items: rows.map((comment) => ({
                        comment,
                        mentionUserIds: mentionUserIds.get(comment.id) ?? [],
                    })),
                    total: totalRow[0]?.value ?? 0,
                }
            })
        })
    }

    /** The row as stored, including a soft-delete stamp (the service decides). */
    findById(commentId: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const [row] = await db
                    .select()
                    .from(resourceComments)
                    .where(eq(resourceComments.id, commentId))
                    .limit(1)
                return row ?? null
            })
        })
    }

    /** Insert the comment and its resolved mention rows, atomically. */
    insertWithMentions(input: {
        readonly organizationId: string
        readonly projectId: string | null
        readonly resourceKind: ResourceCommentKind
        readonly resourceId: string
        readonly authorId: string
        readonly body: string
        readonly mentionUserIds: readonly string[]
    }) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            const now = new Date()
            const row = yield* database.transaction(
                Effect.gen(function* () {
                    const [created] = yield* database.use((tx) =>
                        tx
                            .insert(resourceComments)
                            .values({
                                id: randomUUID(),
                                organizationId: input.organizationId,
                                projectId: input.projectId,
                                resourceKind: input.resourceKind,
                                resourceId: input.resourceId,
                                authorId: input.authorId,
                                body: input.body,
                                createdAt: now,
                                updatedAt: now,
                            })
                            .returning()
                    )
                    if (!created) return null
                    if (input.mentionUserIds.length > 0) {
                        yield* database.use((tx) =>
                            tx
                                .insert(resourceCommentMentions)
                                .values(
                                    mentionRows(
                                        created.id,
                                        input.organizationId,
                                        input.mentionUserIds,
                                        now
                                    )
                                )
                        )
                    }
                    return created
                })
            )
            if (row === null) {
                return yield* Effect.die(
                    new Error('comment insert returned no row')
                )
            }
            return row
        })
    }

    /**
     * Replace body + mention set, appending the PRIOR body as a revision in
     * the same transaction. Returns the updated row, or null when the comment
     * vanished between the caller's check and this write.
     */
    updateWithRevision(input: {
        readonly commentId: string
        readonly body: string
        readonly mentionUserIds: readonly string[]
        readonly editedBy: string
        readonly organizationId: string
    }) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            const now = new Date()
            return yield* database.transaction(
                Effect.gen(function* () {
                    const [current] = yield* database.use((tx) =>
                        tx
                            .select()
                            .from(resourceComments)
                            .where(
                                and(
                                    eq(resourceComments.id, input.commentId),
                                    isNull(resourceComments.deletedAt)
                                )
                            )
                            .limit(1)
                    )
                    if (!current) return null

                    yield* database.use((tx) =>
                        tx.insert(resourceCommentRevisions).values({
                            id: randomUUID(),
                            commentId: current.id,
                            body: current.body,
                            editedBy: input.editedBy,
                            createdAt: now,
                        })
                    )

                    const [updated] = yield* database.use((tx) =>
                        tx
                            .update(resourceComments)
                            .set({
                                body: input.body,
                                updatedAt: now,
                                editedAt: now,
                            })
                            .where(eq(resourceComments.id, current.id))
                            .returning()
                    )
                    if (!updated) return null

                    yield* database.use((tx) =>
                        tx
                            .delete(resourceCommentMentions)
                            .where(
                                eq(
                                    resourceCommentMentions.commentId,
                                    current.id
                                )
                            )
                    )
                    if (input.mentionUserIds.length > 0) {
                        yield* database.use((tx) =>
                            tx
                                .insert(resourceCommentMentions)
                                .values(
                                    mentionRows(
                                        current.id,
                                        input.organizationId,
                                        input.mentionUserIds,
                                        now
                                    )
                                )
                        )
                    }
                    return updated
                })
            )
        })
    }

    /** Soft-delete: stamp `deleted_at`; the row and its revisions survive. */
    softDelete(commentId: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const now = new Date()
                const [row] = await db
                    .update(resourceComments)
                    .set({ deletedAt: now, updatedAt: now })
                    .where(
                        and(
                            eq(resourceComments.id, commentId),
                            isNull(resourceComments.deletedAt)
                        )
                    )
                    .returning()
                return row ?? null
            })
        })
    }

    /** Every prior body of one comment, oldest first. */
    listRevisions(commentId: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                return await db
                    .select()
                    .from(resourceCommentRevisions)
                    .where(eq(resourceCommentRevisions.commentId, commentId))
                    .orderBy(asc(resourceCommentRevisions.createdAt))
            })
        })
    }

    /** Author profiles for a page of comments, by id. */
    findAuthors(userIds: readonly string[]) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async (): Promise<CommentAuthor[]> => {
                if (userIds.length === 0) return []
                return await db
                    .select({
                        id: user.id,
                        name: user.name,
                        email: user.email,
                    })
                    .from(user)
                    .where(inArray(user.id, [...new Set(userIds)]))
            })
        })
    }

    /** Which of these ids are real accounts (the project-less mention check). */
    findExistingUserIds(userIds: readonly string[]) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async (): Promise<string[]> => {
                if (userIds.length === 0) return []
                const rows = await db
                    .select({ id: user.id })
                    .from(user)
                    .where(inArray(user.id, [...new Set(userIds)]))
                return rows.map((row) => row.id)
            })
        })
    }

    /** Stored mention sets for a page of comments, in write order. */
    private async mentionsFor(
        db: DatabaseShape['db'],
        commentIds: readonly string[]
    ): Promise<Map<string, string[]>> {
        const byComment = new Map<string, string[]>()
        if (commentIds.length === 0) return byComment
        const rows = await db
            .select({
                commentId: resourceCommentMentions.commentId,
                userId: resourceCommentMentions.userId,
            })
            .from(resourceCommentMentions)
            .where(inArray(resourceCommentMentions.commentId, [...commentIds]))
            .orderBy(asc(resourceCommentMentions.createdAt))
        for (const row of rows) {
            const ids = byComment.get(row.commentId) ?? []
            ids.push(row.userId)
            byComment.set(row.commentId, ids)
        }
        return byComment
    }
}

export type CommentStoreShape = CommentStoreImpl

/** Effect key = NestJS token. */
export class CommentStore extends Context.Service<
    CommentStore,
    CommentStoreShape
>()('project/CommentStore') {
    static readonly live: CommentStoreShape = new CommentStoreImpl()
}

export type { ResourceCommentRow }
