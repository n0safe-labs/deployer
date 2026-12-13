import type {
    BffComment,
    BffCommentHistory,
} from '@deployer/bff-contracts/modules/comments'

export type {
    BffComment,
    BffCommentHistory,
    BffCommentPage,
} from '@deployer/bff-contracts/modules/comments'

/** The resources a comment can hang off (the project contract's closed vocabulary). */
export type CommentResourceKind = 'project' | 'service' | 'release' | 'incident'

/** One prior body in a comment's edit history (`BffCommentHistory.items` row). */
export type CommentRevision = BffCommentHistory['items'][number]

/**
 * A person the compose box can mention, as offered by a host that honestly
 * knows the project's members. No BFF member-list procedure exists yet (see
 * `docs/feature-wave/D05-integration.md`), so hosts that cannot supply this
 * list leave it empty and the box degrades to free text; the server's typed
 * `comment_mention_unknown` refusal then names the offenders inline.
 */
export interface MentionMember {
    userId: string
    /** The display name the picker button shows; the token still carries the id. */
    label: string
}

/** The server's body bounds (the contract's `resourceCommentBodySchema`), mirrored for the compose box. */
export const COMMENT_BODY_MAX_LENGTH = 4000

/** Why a draft cannot be posted, in one clause; null when it can. */
export function commentBodyError(body: string): string | null {
    const trimmed = body.trim()
    if (trimmed === '') return 'Write a comment first'
    if (trimmed.length > COMMENT_BODY_MAX_LENGTH) {
        return `Comments are at most ${String(COMMENT_BODY_MAX_LENGTH)} characters`
    }
    return null
}

/**
 * The `@<userId>` token grammar, the same one the project tier parses
 * (`resourceCommentMentionTokenPattern`): a token starts at the beginning of
 * the body or after whitespace (so `mail@host` is prose, not a mention) and
 * the id is `[A-Za-z0-9][A-Za-z0-9_-]*`.
 */
const MENTION_TOKEN_PATTERN = /(^|\s)@([A-Za-z0-9][A-Za-z0-9_-]*)/g

/** One piece of a comment body: plain text, or one `@token` mention. */
export type CommentBodySegment =
    | { type: 'text'; value: string }
    | { type: 'mention'; value: string; userId: string }

/**
 * Split a stored body into text and mention segments for safe rendering.
 *
 * The body is bounded plain text, never HTML: segments are rendered as React
 * text (a mention segment becomes a highlighted span), so markup in a body
 * can never execute or reshape the page. This is the renderer side of the
 * one grammar above — the same match the server resolves mentions from.
 */
export function tokenizeCommentBody(body: string): CommentBodySegment[] {
    if (body === '') return []
    const segments: CommentBodySegment[] = []
    let cursor = 0
    for (const match of body.matchAll(MENTION_TOKEN_PATTERN)) {
        const whitespace = match[1] ?? ''
        const userId = match[2]
        if (userId === undefined) continue
        const mentionStart = match.index + whitespace.length
        if (mentionStart > cursor) {
            segments.push({
                type: 'text',
                value: body.slice(cursor, mentionStart),
            })
        }
        segments.push({
            type: 'mention',
            value: `@${userId}`,
            userId,
        })
        cursor = mentionStart + userId.length + 1
    }
    if (cursor < body.length) {
        segments.push({ type: 'text', value: body.slice(cursor) })
    }
    return segments
}

/** The user ids named by `@tokens` in `body`, deduplicated, in first-use order. */
export function parseMentionIds(body: string): string[] {
    const ids: string[] = []
    const seen = new Set<string>()
    for (const segment of tokenizeCommentBody(body)) {
        if (segment.type === 'mention' && !seen.has(segment.userId)) {
            seen.add(segment.userId)
            ids.push(segment.userId)
        }
    }
    return ids
}

/**
 * Insert `@<userId>` at a textarea selection, replacing it.
 *
 * A separating space is added before the token when the preceding character
 * is not whitespace (the grammar only recognises a token at the start or
 * after whitespace) and after it when the following character is not
 * whitespace, so the inserted token always parses as a mention. The returned
 * cursor sits just past the token (and its trailing space, when one was
 * added), ready to keep typing.
 */
export function insertMentionToken(
    body: string,
    userId: string,
    selectionStart: number,
    selectionEnd: number
): { body: string; cursor: number } {
    if (userId === '') return { body, cursor: selectionStart }
    const start = Math.min(Math.max(selectionStart, 0), body.length)
    const end = Math.min(Math.max(selectionEnd, start), body.length)
    const token = `@${userId}`
    const before = body.slice(0, start)
    const after = body.slice(end)
    const needsLeadingSpace = before !== '' && !/\s$/.test(before)
    const needsTrailingSpace = after !== '' && !/^\s/.test(after)
    const inserted = `${needsLeadingSpace ? ' ' : ''}${token}${
        needsTrailingSpace ? ' ' : ''
    }`
    return {
        body: `${before}${inserted}${after}`,
        cursor: start + inserted.length,
    }
}

/** The author's display name; a deleted account (`author: null`) is a former member, never an invented name. */
export function commentAuthorLabel(
    comment: Pick<BffComment, 'author'>
): string {
    return comment.author === null ? 'Former member' : comment.author.name
}

/** A one-line excerpt naming a comment in a dialog title, whitespace-collapsed. */
export function commentExcerpt(body: string, maxLength = 60): string {
    const collapsed = body.replace(/\s+/g, ' ').trim()
    if (collapsed.length <= maxLength) return collapsed
    return `${collapsed.slice(0, Math.max(0, maxLength - 1)).trimEnd()}…`
}

function recordOf(value: unknown): Record<string, unknown> | null {
    return typeof value === 'object' && value !== null
        ? (value as Record<string, unknown>)
        : null
}

/**
 * The offending ids of a `comment_mention_unknown` refusal, read from the
 * typed error payload (`mentionUserIds`), or an empty list for any other
 * failure. Both wire shapes are honoured: the oRPC error's own `code`
 * (`COMMENT_MENTION_UNKNOWN`) and the payload's literal code
 * (`comment_mention_unknown`) under `data`.
 */
export function unknownMentionIds(error: unknown): string[] {
    const record = recordOf(error)
    if (record === null) return []
    const data = recordOf(record['data'])
    const code = record['code']
    const dataCode = data?.['code']
    const isMentionUnknown =
        code === 'COMMENT_MENTION_UNKNOWN' ||
        dataCode === 'comment_mention_unknown' ||
        dataCode === 'COMMENT_MENTION_UNKNOWN'
    if (!isMentionUnknown) return []
    const ids = data?.['mentionUserIds']
    if (!Array.isArray(ids)) return []
    return ids.filter((id): id is string => typeof id === 'string')
}

/** True when the failure is the typed mention refusal (so the draft is kept and the ids are named inline). */
export function isMentionUnknownError(error: unknown): boolean {
    return unknownMentionIds(error).length > 0
}

/** The inline sentence naming every refused mention: "These mentions are not members …: @a, @b". */
export function unknownMentionSentence(ids: readonly string[]): string {
    const named = ids.map((id) => `@${id}`).join(', ')
    return `These mentions are not members of this project and were not notified: ${named}. Remove them or mention a member instead.`
}
