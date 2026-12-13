'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'

import {
    Button,
    ConfirmDialog,
    DeferredLoading,
    EmptyState,
    InlineAlert,
    Panel,
    PendingRegion,
    ReadError,
    StaleMarker,
    Textarea,
    Time,
} from '@deployer/ui/dashboard'

import {
    useCommentHistory,
    useComments,
    useCreateComment,
    useRemoveComment,
    useUpdateComment,
} from '../hooks'
import {
    commentAuthorLabel,
    commentBodyError,
    commentExcerpt,
    insertMentionToken,
    tokenizeCommentBody,
    unknownMentionIds,
    unknownMentionSentence,
} from '../models'

import type { BffComment, CommentResourceKind, MentionMember } from '../models'

export interface CommentPanelProps {
    /** The permission boundary; required unless `resourceKind` is `incident`. */
    projectId?: string | null
    resourceKind: CommentResourceKind
    resourceId: string
    /** Panel heading; defaults to "Comments". */
    title?: string
    /**
     * Members the compose box may offer for `@mention` insertion. No BFF
     * member-list read exists yet, so a host that cannot supply this list
     * omits it: the box then degrades to free text and the server's typed
     * `comment_mention_unknown` refusal is shown inline, naming offenders.
     */
    members?: readonly MentionMember[]
}

/**
 * A comment body as plain text with `@token` mentions highlighted.
 *
 * The body is bounded text, never HTML: each segment is rendered as React
 * text and a mention becomes a styled span, so markup in a stored body can
 * neither execute nor reshape the page.
 */
export function CommentBodyText({ body }: { body: string }) {
    return (
        <span className="whitespace-pre-wrap">
            {tokenizeCommentBody(body).map((segment, index) =>
                segment.type === 'mention' ? (
                    <span
                        key={index}
                        className="bg-muted rounded px-1 font-medium"
                    >
                        {segment.value}
                    </span>
                ) : (
                    <span key={index}>{segment.value}</span>
                )
            )}
        </span>
    )
}

/** One comment's prior bodies, oldest first, read only while its history is open. */
function CommentHistoryList({ commentId }: { commentId: string }) {
    const history = useCommentHistory(commentId, true)
    if (history.isPending) {
        return <DeferredLoading busy shape="detail" rows={2} />
    }
    if (history.isError && history.data === undefined) {
        return (
            <ReadError
                what="this comment's history"
                onRetry={() => void history.refetch()}
            />
        )
    }
    const items = history.data?.items ?? []
    if (items.length === 0) {
        return (
            <p className="text-muted-foreground text-sm">
                No earlier version is recorded.
            </p>
        )
    }
    return (
        <div className="space-y-2">
            <p className="text-muted-foreground text-xs font-medium">
                Earlier versions, oldest first
            </p>
            <ul className="space-y-2">
                {items.map((revision) => (
                    <li
                        key={revision.id}
                        className="border-border bg-muted/40 rounded-lg border px-3 py-2 text-sm"
                    >
                        <CommentBodyText body={revision.body} />
                        <p className="text-muted-foreground mt-1 text-xs">
                            <Time value={revision.createdAt} />
                        </p>
                    </li>
                ))}
            </ul>
        </div>
    )
}

/**
 * The comment thread of one project, service, release or incident.
 *
 * Controls follow the server's per-row facts (`canEdit`/`canDelete`), never
 * a screen-side guess at authorship. There is no polling: the thread reads
 * on open and refetches after this panel's own writes.
 */
export function CommentPanel({
    projectId,
    resourceKind,
    resourceId,
    title,
    members,
}: CommentPanelProps) {
    const readable =
        resourceId !== '' &&
        (resourceKind === 'incident' ||
            (projectId !== undefined && projectId !== null && projectId !== ''))
    const query = useComments({ projectId, resourceKind, resourceId })
    const [draft, setDraft] = useState('')
    const [editingId, setEditingId] = useState<string | null>(null)
    const [editDraft, setEditDraft] = useState('')
    const [historyFor, setHistoryFor] = useState<string | null>(null)
    const [deleting, setDeleting] = useState<BffComment | null>(null)
    const composeRef = useRef<HTMLTextAreaElement>(null)
    const pendingCursor = useRef<number | null>(null)

    const create = useCreateComment(() => {
        setDraft('')
    })
    const update = useUpdateComment(() => {
        setEditingId(null)
        setEditDraft('')
    })
    const remove = useRemoveComment(() => {
        setDeleting(null)
    })

    useEffect(() => {
        const cursor = pendingCursor.current
        if (cursor === null) return
        pendingCursor.current = null
        const element = composeRef.current
        if (element === null) return
        element.focus()
        element.setSelectionRange(cursor, cursor)
    }, [draft])

    const insertMember = (member: MentionMember) => {
        const element = composeRef.current
        const start = element?.selectionStart ?? draft.length
        const end = element?.selectionEnd ?? start
        const result = insertMentionToken(draft, member.userId, start, end)
        pendingCursor.current = result.cursor
        setDraft(result.body)
    }

    const unknownIds = [
        ...unknownMentionIds(create.error),
        ...unknownMentionIds(update.error),
    ]

    const draftError = commentBodyError(draft)

    let body: ReactNode
    if (!readable) {
        body = (
            <div className="p-4">
                <InlineAlert tone="warn" title="Project unknown">
                    This {resourceKind} is not tied to a project here, so its
                    comments cannot be read or posted yet.
                </InlineAlert>
            </div>
        )
    } else if (query.isPending) {
        body = (
            <div className="p-4">
                <DeferredLoading busy shape="detail" rows={3} />
            </div>
        )
    } else if (query.isError && query.data === undefined) {
        body = (
            <div className="p-4">
                <ReadError
                    what="these comments"
                    onRetry={() => void query.refetch()}
                />
            </div>
        )
    } else {
        const items = query.data?.items ?? []
        const total = query.data?.total ?? items.length
        body = (
            <div className="space-y-4 p-4">
                {query.isError && query.data !== undefined ? (
                    <StaleMarker
                        since={query.errorUpdatedAt}
                        onRetry={() => void query.refetch()}
                    />
                ) : null}

                <PendingRegion pending={query.isFetching}>
                    {items.length === 0 ? (
                        <EmptyState
                            title="No comments yet"
                            hint="Post the first comment. Mention a project member with @<id> and they are notified; a mention that is not a member is refused and named below, never silently dropped."
                        />
                    ) : (
                        <ul className="divide-border divide-y">
                            {items.map((comment) => (
                                <li key={comment.id} className="space-y-2 py-3">
                                    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-sm">
                                        <span className="font-medium">
                                            {commentAuthorLabel(comment)}
                                        </span>
                                        <span className="text-muted-foreground text-xs">
                                            <Time value={comment.createdAt} />
                                        </span>
                                        {comment.editedAt !== null ? (
                                            <button
                                                type="button"
                                                className="text-muted-foreground text-xs hover:underline"
                                                aria-expanded={
                                                    historyFor === comment.id
                                                }
                                                onClick={() => {
                                                    setHistoryFor((open) =>
                                                        open === comment.id
                                                            ? null
                                                            : comment.id
                                                    )
                                                }}
                                            >
                                                Edited · history
                                            </button>
                                        ) : null}
                                    </div>

                                    {editingId === comment.id ? (
                                        <div className="space-y-2">
                                            <Textarea
                                                aria-label="Edit comment"
                                                value={editDraft}
                                                rows={3}
                                                onChange={(event) => {
                                                    setEditDraft(
                                                        event.target.value
                                                    )
                                                }}
                                            />
                                            <div className="flex flex-wrap gap-2">
                                                <Button
                                                    size="sm"
                                                    variant="primary"
                                                    loading={update.pending}
                                                    disabled={
                                                        commentBodyError(
                                                            editDraft
                                                        ) !== null ||
                                                        editDraft.trim() ===
                                                            comment.body
                                                    }
                                                    onClick={() => {
                                                        update.mutate({
                                                            commentId:
                                                                comment.id,
                                                            body: editDraft.trim(),
                                                        })
                                                    }}
                                                >
                                                    Save comment
                                                </Button>
                                                <Button
                                                    size="sm"
                                                    variant="secondary"
                                                    disabled={update.pending}
                                                    onClick={() => {
                                                        setEditingId(null)
                                                        setEditDraft('')
                                                    }}
                                                >
                                                    Cancel
                                                </Button>
                                            </div>
                                        </div>
                                    ) : (
                                        <p className="text-sm">
                                            <CommentBodyText
                                                body={comment.body}
                                            />
                                        </p>
                                    )}

                                    {historyFor === comment.id ? (
                                        <CommentHistoryList
                                            commentId={comment.id}
                                        />
                                    ) : null}

                                    {editingId !== comment.id ? (
                                        <div className="flex flex-wrap gap-2">
                                            {comment.canEdit ? (
                                                <Button
                                                    size="sm"
                                                    variant="quiet"
                                                    onClick={() => {
                                                        setEditingId(comment.id)
                                                        setEditDraft(
                                                            comment.body
                                                        )
                                                    }}
                                                >
                                                    Edit comment
                                                </Button>
                                            ) : null}
                                            {comment.canDelete ? (
                                                <Button
                                                    size="sm"
                                                    variant="quiet"
                                                    onClick={() => {
                                                        setDeleting(comment)
                                                    }}
                                                >
                                                    Delete comment
                                                </Button>
                                            ) : null}
                                        </div>
                                    ) : null}
                                </li>
                            ))}
                        </ul>
                    )}
                    {total > items.length ? (
                        <p className="text-muted-foreground text-xs">
                            Showing the first {String(items.length)} of{' '}
                            {String(total)} comments, oldest first.
                        </p>
                    ) : null}
                </PendingRegion>

                <div className="border-border space-y-3 border-t pt-4">
                    {unknownIds.length > 0 ? (
                        <InlineAlert
                            tone="danger"
                            title="A mention was refused"
                        >
                            {unknownMentionSentence(unknownIds)}
                        </InlineAlert>
                    ) : null}

                    {members !== undefined && members.length > 0 ? (
                        <div className="flex flex-wrap items-center gap-2">
                            <span className="text-muted-foreground text-sm">
                                Mention
                            </span>
                            {members.map((member) => (
                                <Button
                                    key={member.userId}
                                    size="sm"
                                    variant="secondary"
                                    onClick={() => {
                                        insertMember(member)
                                    }}
                                >
                                    @{member.label}
                                </Button>
                            ))}
                        </div>
                    ) : (
                        <p className="text-muted-foreground text-sm">
                            Mention a project member with @&lt;id&gt;. A mention
                            that is not a member is refused and named above.
                        </p>
                    )}

                    <Textarea
                        ref={composeRef}
                        aria-label="Write a comment"
                        value={draft}
                        rows={3}
                        maxLength={4000}
                        placeholder="Write a comment…"
                        onChange={(event) => {
                            setDraft(event.target.value)
                        }}
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-muted-foreground text-xs">
                            {draft.trim() !== '' && draftError !== null
                                ? draftError
                                : `${String(draft.length)} / 4000`}
                        </span>
                        <Button
                            variant="primary"
                            loading={create.pending}
                            disabled={draftError !== null}
                            onClick={() => {
                                create.mutate({
                                    projectId,
                                    resourceKind,
                                    resourceId,
                                    body: draft.trim(),
                                })
                            }}
                        >
                            Post comment
                        </Button>
                    </div>
                </div>
            </div>
        )
    }

    return (
        <>
            <Panel title={title ?? 'Comments'}>{body}</Panel>
            <ConfirmDialog
                open={deleting !== null}
                onOpenChange={(open) => {
                    if (!open) setDeleting(null)
                }}
                title="Delete this comment?"
                consequence={`“${deleting === null ? '' : commentExcerpt(deleting.body)}” will be removed from this thread. This cannot be undone.`}
                confirmLabel="Delete comment"
                destructive
                pending={remove.pending}
                onConfirm={async () => {
                    if (deleting !== null) {
                        await remove.mutateAsync({
                            commentId: deleting.id,
                        })
                    }
                }}
            />
        </>
    )
}
