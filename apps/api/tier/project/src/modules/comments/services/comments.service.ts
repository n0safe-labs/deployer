import { Context, Effect } from 'effect'

import { parseResourceCommentMentionIds } from '@deployer/project-contracts/modules/comments/index'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'

import { ActivityRecorder } from '@/modules/activity/services/activity-recorder.service'
import { ProjectStore } from '@/modules/project/repositories/project.repository'
import { assertProjectAccessWithRole } from '@/modules/project/services/project-access'

import {
    CommentForbidden,
    CommentNotFound,
    commentMentionUnknownError,
} from '../domain/comments.errors'
import {
    CommentStore,
    type CommentAuthor,
    type CommentWithMentions,
} from '../repositories/comments.repository'

import type { ResourceCommentRow } from '@deployer/schema/global/project/resource-comment'
import type {
    ResourceCommentCreateInput,
    ResourceCommentListInput,
    ResourceCommentUpdateInput,
} from '@deployer/project-contracts/modules/comments/index'

/** The stored mention set: body `@tokens` UNION the explicit ids, first-use order. */
function unionMentionIds(
    body: string,
    mentionUserIds: readonly string[] | undefined
): string[] {
    const ids = parseResourceCommentMentionIds(body)
    for (const id of mentionUserIds ?? []) {
        if (!ids.includes(id)) ids.push(id)
    }
    return ids
}

/** Where a `comment_posted` feed entry opens, by the resource it hangs off. */
function hrefFor(input: {
    readonly projectId: string | null
    readonly resourceKind: ResourceCommentRow['resourceKind']
    readonly resourceId: string
}): string {
    switch (input.resourceKind) {
        case 'service':
            return `/services/${input.resourceId}`
        case 'release':
            return `/releases/${input.resourceId}`
        case 'incident':
            return `/inbox/incidents/${encodeURIComponent(input.resourceId)}`
        case 'project':
            return `/projects/${input.resourceId}`
    }
}

const EXCERPT_LIMIT = 140

/**
 * Resource comments (D05): threads, mentions, edit history, soft delete.
 *
 * Permission model:
 * - With a `projectId`, every operation proves project `read` access through
 *   the neighbours' `assertProjectAccessWithRole` — a missing project is
 *   their `ResourceNotFound`, a non-member their `ProjectForbidden`, i.e.
 *   the invisible-project convention. Edit additionally requires authorship;
 *   remove requires authorship or project `admin` (owner/maintainer, the
 *   neighbours' admin level); history follows the LIST permission (project
 *   read) — any member may audit a thread they can read, the author included
 *   by membership. That choice is deliberate: revisions are evidence about a
 *   shared thread, not a private author channel.
 * - Mentions are validated against CURRENT membership at write time (the
 *   project owner plus its collaborator rows). An unknown or non-member id
 *   from tokens OR the explicit array is `COMMENT_MENTION_UNKNOWN` (422)
 *   listing every offending id — never a silent drop.
 * - Project-less incident comments (`projectId` null, `resourceKind`
 *   `incident` only — the contract refine and the DB check both enforce it)
 *   are the DEGRADED path: this tier cannot verify incident visibility, so
 *   it accepts any authenticated caller (the BFF forwards the caller's
 *   claim; there is no internal-caller distinction to check here beyond
 *   `requireAuth`), validates mentions against existing accounts, and leaves
 *   incident visibility to the BFF, which gates list/create before
 *   forwarding (see the BFF comments module). `comment_posted` activity is
 *   NOT recorded for project-less comments: the feed table's `project_id`
 *   is NOT NULL, and there is no project feed to put the entry in.
 */
class CommentsServiceImpl {
    list(input: ResourceCommentListInput, callerId: string) {
        return Effect.gen({ self: this }, function* () {
            if (input.projectId != null) {
                yield* assertProjectAccessWithRole(
                    input.projectId,
                    callerId,
                    'read'
                )
            }
            const store = yield* CommentStore
            const page = yield* store.listPage({
                projectId: input.projectId ?? null,
                resourceKind: input.resourceKind,
                resourceId: input.resourceId,
                page: input.page,
                pageSize: input.pageSize,
            })
            const authors = yield* this.authorsOf(
                page.items.map((item) => item.comment.authorId)
            )
            return {
                items: page.items.map((item) => this.toComment(item, authors)),
                total: page.total,
                page: input.page,
                pageSize: input.pageSize,
            }
        })
    }

    create(input: ResourceCommentCreateInput, callerId: string) {
        return Effect.gen({ self: this }, function* () {
            const project =
                input.projectId != null
                    ? yield* assertProjectAccessWithRole(
                          input.projectId,
                          callerId,
                          'read'
                      )
                    : null
            const mentionUserIds = unionMentionIds(
                input.body,
                input.mentionUserIds
            )
            yield* this.validateMentions(
                mentionUserIds,
                project?.project ?? null,
                input.projectId ?? null
            )

            const store = yield* CommentStore
            const row = yield* store.insertWithMentions({
                organizationId: currentOrganizationId(),
                projectId: input.projectId ?? null,
                resourceKind: input.resourceKind,
                resourceId: input.resourceId,
                authorId: callerId,
                body: input.body,
                mentionUserIds,
            })

            // The feed entry is a consequence of the comment, not a condition
            // of it: a failed fan-out write must not un-post a comment the
            // author already sees. Log it where an operator will look.
            if (input.projectId != null) {
                const recorder = yield* ActivityRecorder
                yield* recorder
                    .record(
                        {
                            projectId: input.projectId,
                            actorId: callerId,
                            actorKind: 'user',
                            kind: 'comment_posted',
                            resourceKind: input.resourceKind,
                            resourceId: input.resourceId,
                            resourceLabel: null,
                            href: hrefFor({
                                projectId: input.projectId,
                                resourceKind: input.resourceKind,
                                resourceId: input.resourceId,
                            }),
                            detail:
                                input.body.length > EXCERPT_LIMIT
                                    ? `${input.body.slice(0, EXCERPT_LIMIT)}…`
                                    : input.body,
                        },
                        { mentionUserIds }
                    )
                    .pipe(
                        Effect.catch((cause) =>
                            Effect.logWarning(
                                `comment_posted activity for comment ${row.id} could not be recorded: ${String(cause)}`
                            )
                        )
                    )
            }

            const authors = yield* this.authorsOf([callerId])
            return this.toComment({ comment: row, mentionUserIds }, authors)
        })
    }

    update(
        commentId: string,
        input: ResourceCommentUpdateInput,
        callerId: string
    ) {
        return Effect.gen({ self: this }, function* () {
            const row = yield* this.loadLive(commentId)
            const project =
                row.projectId != null
                    ? yield* assertProjectAccessWithRole(
                          row.projectId,
                          callerId,
                          'read'
                      )
                    : null
            if (row.authorId !== callerId) {
                return yield* Effect.fail(
                    new CommentForbidden({
                        reason: 'Only the author can edit a comment',
                    })
                )
            }
            const mentionUserIds = unionMentionIds(
                input.body,
                input.mentionUserIds
            )
            yield* this.validateMentions(
                mentionUserIds,
                project?.project ?? null,
                row.projectId
            )

            const store = yield* CommentStore
            const updated = yield* store.updateWithRevision({
                commentId,
                body: input.body,
                mentionUserIds,
                editedBy: callerId,
                organizationId: currentOrganizationId(),
            })
            if (updated === null) {
                return yield* Effect.fail(new CommentNotFound({ commentId }))
            }
            const authors = yield* this.authorsOf([callerId])
            return this.toComment({ comment: updated, mentionUserIds }, authors)
        })
    }

    remove(commentId: string, callerId: string) {
        return Effect.gen({ self: this }, function* () {
            const row = yield* this.loadLive(commentId)
            if (row.projectId != null) {
                yield* assertProjectAccessWithRole(
                    row.projectId,
                    callerId,
                    'read'
                )
                if (row.authorId !== callerId) {
                    // Author-or-admin: `admin` is the neighbours' level for
                    // owner+maintainer (see projectRules.ACCESS_GRANTS).
                    yield* assertProjectAccessWithRole(
                        row.projectId,
                        callerId,
                        'admin'
                    )
                }
            } else if (row.authorId !== callerId) {
                return yield* Effect.fail(
                    new CommentForbidden({
                        reason: 'Only the author can remove a project-less incident comment',
                    })
                )
            }

            const store = yield* CommentStore
            const deleted = yield* store.softDelete(commentId)
            if (deleted === null) {
                return yield* Effect.fail(new CommentNotFound({ commentId }))
            }
            if (deleted.deletedAt === null) {
                return yield* Effect.fail(new CommentNotFound({ commentId }))
            }
            return {
                commentId,
                deletedAt: deleted.deletedAt.toISOString(),
            }
        })
    }

    history(commentId: string, callerId: string) {
        return Effect.gen({ self: this }, function* () {
            const row = yield* this.loadLive(commentId)
            if (row.projectId != null) {
                yield* assertProjectAccessWithRole(
                    row.projectId,
                    callerId,
                    'read'
                )
            }
            // Project-less history is the same degraded path as the other
            // project-less operations (see class docs): the BFF gates
            // list/create on incident visibility; history has no resource
            // key to gate on before the row is loaded.
            const store = yield* CommentStore
            const revisions = yield* store.listRevisions(commentId)
            return {
                commentId,
                items: revisions.map((revision) => ({
                    id: revision.id,
                    commentId: revision.commentId,
                    body: revision.body,
                    editedBy: revision.editedBy,
                    createdAt: revision.createdAt.toISOString(),
                })),
            }
        })
    }

    /** The live row, or the 404 a deleted/missing comment earns on every read. */
    private loadLive(commentId: string) {
        return Effect.gen({ self: this }, function* () {
            const store = yield* CommentStore
            const row = yield* store.findById(commentId)
            if (row?.deletedAt !== null) {
                return yield* Effect.fail(new CommentNotFound({ commentId }))
            }
            return row
        })
    }

    /**
     * Every mentioned id must be mentionable: a current project member when
     * the comment has a project, an existing account when it does not.
     */
    private validateMentions(
        mentionUserIds: readonly string[],
        project: { readonly ownerId: string } | null,
        projectId: string | null
    ) {
        return Effect.gen({ self: this }, function* () {
            if (mentionUserIds.length === 0) return
            let known: ReadonlySet<string>
            if (project !== null && projectId !== null) {
                const projects = yield* ProjectStore
                const collaborators =
                    yield* projects.findCollaboratorsByProject(projectId)
                known = new Set([
                    project.ownerId,
                    ...collaborators.map((c) => c.userId),
                ])
            } else {
                const store = yield* CommentStore
                known = new Set(
                    yield* store.findExistingUserIds(mentionUserIds)
                )
            }
            const unknown = mentionUserIds.filter((id) => !known.has(id))
            if (unknown.length > 0) {
                return yield* Effect.fail(commentMentionUnknownError(unknown))
            }
        })
    }

    private authorsOf(userIds: readonly (string | null)[]) {
        return Effect.gen({ self: this }, function* () {
            const store = yield* CommentStore
            const ids = userIds.filter(
                (id): id is string => id !== null && id !== ''
            )
            const authors = yield* store.findAuthors(ids)
            return new Map(authors.map((author) => [author.id, author]))
        })
    }

    private toComment(
        item: CommentWithMentions,
        authors: ReadonlyMap<string, CommentAuthor>
    ) {
        const { comment } = item
        return {
            id: comment.id,
            projectId: comment.projectId,
            resourceKind: comment.resourceKind,
            resourceId: comment.resourceId,
            author:
                comment.authorId === null
                    ? null
                    : (authors.get(comment.authorId) ?? null),
            mentionUserIds: [...item.mentionUserIds],
            body: comment.body,
            createdAt: comment.createdAt.toISOString(),
            updatedAt: comment.updatedAt.toISOString(),
            editedAt: comment.editedAt?.toISOString() ?? null,
        }
    }
}

export type CommentsServiceShape = CommentsServiceImpl

/** Effect key = NestJS token. */
export class CommentsService extends Context.Service<
    CommentsService,
    CommentsServiceShape
>()('project/CommentsService') {
    static readonly live: CommentsServiceShape = new CommentsServiceImpl()
}
