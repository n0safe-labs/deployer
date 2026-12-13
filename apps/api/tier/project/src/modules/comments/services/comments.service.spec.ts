import { Cause, Effect, Exit, Option } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { ORPCError } from '@orpc/server'

import type { ResourceCommentRow } from '@deployer/schema/global/project/resource-comment'

import { ProjectForbidden } from '@/modules/project/domain/project/project.errors'
import { ProjectStore } from '@/modules/project/repositories/project.repository'

import { ActivityRecorder } from '../../activity/services/activity-recorder.service'
import { CommentForbidden } from '../domain/comments.errors'
import { CommentStore } from '../repositories/comments.repository'

import { CommentsService } from './comments.service'

const PROJECT_ID = '22222222-2222-4222-8222-222222222222'
const COMMENT_ID = '11111111-1111-4111-8111-111111111111'
const AT = new Date('2026-12-13T10:00:00.000Z')

const commentRow = (
    overrides: Partial<ResourceCommentRow> = {}
): ResourceCommentRow => ({
    id: COMMENT_ID,
    organizationId: 'org-1',
    projectId: PROJECT_ID,
    resourceKind: 'service',
    resourceId: 'svc-1',
    authorId: 'member-1',
    body: 'first body',
    createdAt: AT,
    updatedAt: AT,
    editedAt: null,
    deletedAt: null,
    ...overrides,
})

/**
 * A stateful world: the comment store filters soft-deleted rows and keeps
 * mention order the way the SQL does, the project store knows one project
 * owned by `owner-1` with `member-1` (member) and `maintainer-1` inside.
 */
function world() {
    const rows = new Map<string, ResourceCommentRow>()
    const mentions = new Map<string, string[]>()
    const revisions: { commentId: string; body: string }[] = []

    const commentStore = {
        listPage: vi.fn(
            (filter: {
                projectId: string | null | undefined
                resourceKind: string
                resourceId: string
                page: number
                pageSize: number
            }) =>
                Effect.succeed({
                    items: [...rows.values()]
                        .filter(
                            (row) =>
                                row.deletedAt === null &&
                                row.resourceKind === filter.resourceKind &&
                                row.resourceId === filter.resourceId &&
                                (filter.projectId == null
                                    ? row.projectId === null
                                    : row.projectId === filter.projectId)
                        )
                        .sort(
                            (a, b) =>
                                a.createdAt.getTime() - b.createdAt.getTime()
                        )
                        .slice(
                            (filter.page - 1) * filter.pageSize,
                            filter.page * filter.pageSize
                        )
                        .map((comment) => ({
                            comment,
                            mentionUserIds: mentions.get(comment.id) ?? [],
                        })),
                    total: [...rows.values()].filter(
                        (row) => row.deletedAt === null
                    ).length,
                })
        ),
        findById: vi.fn((id: string) => Effect.succeed(rows.get(id) ?? null)),
        insertWithMentions: vi.fn(
            (input: {
                organizationId: string
                projectId: string | null
                resourceKind: ResourceCommentRow['resourceKind']
                resourceId: string
                authorId: string
                body: string
                mentionUserIds: readonly string[]
            }) => {
                const row = commentRow({
                    id: `comment-${String(rows.size + 1)}`,
                    projectId: input.projectId,
                    resourceKind: input.resourceKind,
                    resourceId: input.resourceId,
                    authorId: input.authorId,
                    body: input.body,
                })
                rows.set(row.id, row)
                mentions.set(row.id, [...input.mentionUserIds])
                return Effect.succeed(row)
            }
        ),
        updateWithRevision: vi.fn(
            (input: {
                commentId: string
                body: string
                mentionUserIds: readonly string[]
                editedBy: string
            }) => {
                const current = rows.get(input.commentId)
                if (current === undefined || current.deletedAt !== null) {
                    return Effect.succeed(null)
                }
                revisions.push({
                    commentId: current.id,
                    body: current.body,
                })
                const updated: ResourceCommentRow = {
                    ...current,
                    body: input.body,
                    updatedAt: new Date('2026-12-13T11:00:00.000Z'),
                    editedAt: new Date('2026-12-13T11:00:00.000Z'),
                }
                rows.set(updated.id, updated)
                mentions.set(updated.id, [...input.mentionUserIds])
                return Effect.succeed(updated)
            }
        ),
        softDelete: vi.fn((commentId: string) => {
            const current = rows.get(commentId)
            if (current === undefined || current.deletedAt !== null) {
                return Effect.succeed(null)
            }
            const deleted: ResourceCommentRow = {
                ...current,
                deletedAt: new Date('2026-12-13T12:00:00.000Z'),
            }
            rows.set(commentId, deleted)
            return Effect.succeed(deleted)
        }),
        listRevisions: vi.fn((commentId: string) =>
            Effect.succeed(
                revisions
                    .filter((revision) => revision.commentId === commentId)
                    .map((revision, index) => ({
                        id: `rev-${String(index + 1)}`,
                        commentId: revision.commentId,
                        body: revision.body,
                        editedBy: 'member-1',
                        createdAt: new Date(
                            AT.getTime() + (index + 1) * 60_000
                        ),
                    }))
            )
        ),
        findAuthors: vi.fn((userIds: readonly string[]) =>
            Effect.succeed(
                userIds.map((id) => ({
                    id,
                    name: `User ${id}`,
                    email: `${id}@example.test`,
                }))
            )
        ),
        findExistingUserIds: vi.fn((userIds: readonly string[]) =>
            Effect.succeed(
                userIds.filter((id) =>
                    ['owner-1', 'member-1', 'maintainer-1'].includes(id)
                )
            )
        ),
    }

    const projectStore = {
        findById: vi.fn((id: string) =>
            Effect.succeed(
                id === PROJECT_ID
                    ? { id: PROJECT_ID, ownerId: 'owner-1', name: 'Shop' }
                    : null
            )
        ),
        findCollaboratorByUserAndProject: vi.fn(
            (userId: string, projectId: string) => {
                if (projectId !== PROJECT_ID) return Effect.succeed(null)
                if (userId === 'member-1') {
                    return Effect.succeed({ userId, role: 'member' })
                }
                if (userId === 'maintainer-1') {
                    return Effect.succeed({ userId, role: 'maintainer' })
                }
                return Effect.succeed(null)
            }
        ),
        findCollaboratorsByProject: vi.fn((projectId: string) =>
            Effect.succeed(
                projectId === PROJECT_ID
                    ? [
                          { userId: 'member-1', role: 'member' },
                          { userId: 'maintainer-1', role: 'maintainer' },
                      ]
                    : []
            )
        ),
    }

    const recorder = {
        record: vi.fn(() => Effect.succeed({ id: 'activity-1' })),
    }

    const provide = <A, E, R>(
        effect: Effect.Effect<A, E, R>
    ): Effect.Effect<
        A,
        E,
        Exclude<R, CommentStore | ProjectStore | ActivityRecorder>
    > =>
        effect.pipe(
            Effect.provideService(CommentStore, commentStore as never),
            Effect.provideService(ProjectStore, projectStore as never),
            Effect.provideService(ActivityRecorder, recorder as never)
        ) as never

    const run = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
        Effect.runPromise(provide(effect) as Effect.Effect<A, E, never>)

    const runExit = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
        Effect.runPromiseExit(provide(effect) as Effect.Effect<A, E, never>)

    const failureOf = async <A, E, R>(effect: Effect.Effect<A, E, R>) => {
        const exit = await runExit(effect)
        if (!Exit.isFailure(exit)) throw new Error('expected a failure')
        return Option.getOrThrow(Cause.findErrorOption(exit.cause))
    }

    return {
        rows,
        mentions,
        revisions,
        commentStore,
        projectStore,
        recorder,
        run,
        runExit,
        failureOf,
        service: CommentsService.live,
    }
}

const threadInput = {
    projectId: PROJECT_ID,
    resourceKind: 'service' as const,
    resourceId: 'svc-1',
    page: 1,
    pageSize: 20,
}

describe('CommentsService.create', () => {
    it('refuses unknown mentions with the typed 422 naming every offender', async () => {
        const w = world()
        const failure = await w.failureOf(
            w.service.create(
                {
                    projectId: PROJECT_ID,
                    resourceKind: 'service',
                    resourceId: 'svc-1',
                    body: 'hi @member-1 and @ghost',
                    mentionUserIds: ['outsider-1'],
                },
                'member-1'
            )
        )

        expect(failure).toBeInstanceOf(ORPCError)
        const error = failure as InstanceType<typeof ORPCError>
        expect(error.code).toBe('COMMENT_MENTION_UNKNOWN')
        expect(error.data).toMatchObject({
            statusCode: 422,
            code: 'comment_mention_unknown',
            mentionUserIds: ['ghost', 'outsider-1'],
        })
        expect(w.commentStore.insertWithMentions).not.toHaveBeenCalled()
    })

    it('stores the union of tokens and explicit ids, and stamps comment_posted', async () => {
        const w = world()
        const created = await w.run(
            w.service.create(
                {
                    projectId: PROJECT_ID,
                    resourceKind: 'service',
                    resourceId: 'svc-1',
                    body: 'hi @maintainer-1',
                    mentionUserIds: ['owner-1', 'maintainer-1'],
                },
                'member-1'
            )
        )

        expect(created.mentionUserIds).toEqual(['maintainer-1', 'owner-1'])
        expect(created.author?.id).toBe('member-1')
        expect(w.recorder.record).toHaveBeenCalledWith(
            expect.objectContaining({
                projectId: PROJECT_ID,
                actorId: 'member-1',
                kind: 'comment_posted',
                resourceKind: 'service',
            }),
            { mentionUserIds: ['maintainer-1', 'owner-1'] }
        )
    })

    it('validates project-less incident mentions against existing accounts', async () => {
        const w = world()
        const failure = await w.failureOf(
            w.service.create(
                {
                    resourceKind: 'incident',
                    resourceId: 'incident-42',
                    body: 'looking @nobody-1',
                },
                'member-1'
            )
        )

        expect(failure).toBeInstanceOf(ORPCError)
        expect((failure as InstanceType<typeof ORPCError>).data).toMatchObject({
            mentionUserIds: ['nobody-1'],
        })
        // No project, no feed row: the recorder stays out of it.
        expect(w.recorder.record).not.toHaveBeenCalled()
    })
})

describe('CommentsService.list', () => {
    it('refuses a non-member with the neighbours invisible-project refusal', async () => {
        const w = world()
        const failure = await w.failureOf(
            w.service.list(threadInput, 'outsider-1')
        )
        expect(failure).toBeInstanceOf(ProjectForbidden)
    })

    it('hides soft-deleted comments from the thread', async () => {
        const w = world()
        w.rows.set(COMMENT_ID, commentRow())
        w.rows.set('deleted-1', commentRow({ id: 'deleted-1', deletedAt: AT }))

        const page = await w.run(w.service.list(threadInput, 'member-1'))

        expect(page.items.map((item) => item.id)).toEqual([COMMENT_ID])
        expect(page.total).toBe(1)
    })
})

describe('CommentsService.update', () => {
    it('is author-only, appends the prior body as a revision, stamps editedAt', async () => {
        const w = world()
        w.rows.set(COMMENT_ID, commentRow())

        const forbidden = await w.failureOf(
            w.service.update(
                COMMENT_ID,
                { body: 'someone else', mentionUserIds: [] },
                'maintainer-1'
            )
        )
        expect(forbidden).toBeInstanceOf(CommentForbidden)

        const updated = await w.run(
            w.service.update(
                COMMENT_ID,
                { body: 'second body @owner-1', mentionUserIds: [] },
                'member-1'
            )
        )

        expect(updated.body).toBe('second body @owner-1')
        expect(updated.editedAt).not.toBeNull()
        expect(updated.mentionUserIds).toEqual(['owner-1'])
        expect(w.revisions).toEqual([
            { commentId: COMMENT_ID, body: 'first body' },
        ])

        const history = await w.run(w.service.history(COMMENT_ID, 'member-1'))
        expect(history.items.map((item) => item.body)).toEqual(['first body'])
    })
})

describe('CommentsService.remove', () => {
    it('lets a maintainer delete another member comment, and stamps deletedAt', async () => {
        const w = world()
        w.rows.set(COMMENT_ID, commentRow())

        const removed = await w.run(
            w.service.remove(COMMENT_ID, 'maintainer-1')
        )
        expect(removed.commentId).toBe(COMMENT_ID)
        expect(removed.deletedAt).toBeTruthy()

        const page = await w.run(w.service.list(threadInput, 'member-1'))
        expect(page.total).toBe(0)
    })

    it('refuses a plain member deleting someone else comment', async () => {
        const w = world()
        w.rows.set(COMMENT_ID, commentRow({ authorId: 'maintainer-1' }))
        const failure = await w.failureOf(
            w.service.remove(COMMENT_ID, 'member-1')
        )
        expect(failure).toBeInstanceOf(ProjectForbidden)
    })
})
