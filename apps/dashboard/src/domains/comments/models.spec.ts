import { describe, expect, it } from 'vitest'

import {
    commentAuthorLabel,
    commentBodyError,
    commentExcerpt,
    insertMentionToken,
    isMentionUnknownError,
    parseMentionIds,
    tokenizeCommentBody,
    unknownMentionIds,
    unknownMentionSentence,
} from './models'

describe('insertMentionToken', () => {
    it('inserts at an empty body with no added spaces', () => {
        expect(insertMentionToken('', 'u1', 0, 0)).toEqual({
            body: '@u1',
            cursor: 3,
        })
    })

    it('adds a leading space after a word character', () => {
        expect(insertMentionToken('hello', 'u1', 5, 5)).toEqual({
            body: 'hello @u1',
            cursor: 9,
        })
    })

    it('adds no leading space after existing whitespace', () => {
        expect(insertMentionToken('hello ', 'u1', 6, 6)).toEqual({
            body: 'hello @u1',
            cursor: 9,
        })
    })

    it('adds a trailing space before following text', () => {
        expect(insertMentionToken('hello world', 'u1', 6, 6)).toEqual({
            body: 'hello @u1 world',
            cursor: 10,
        })
    })

    it('replaces the selection', () => {
        expect(insertMentionToken('hello there', 'u1', 6, 11)).toEqual({
            body: 'hello @u1',
            cursor: 9,
        })
    })

    it('inserts mid-word and separates both sides so the token parses', () => {
        const result = insertMentionToken('helloworld', 'u1', 5, 5)
        expect(result.body).toBe('hello @u1 world')
        expect(parseMentionIds(result.body)).toEqual(['u1'])
    })

    it('clamps an out-of-range selection', () => {
        expect(insertMentionToken('hi', 'u1', 99, 120)).toEqual({
            body: 'hi @u1',
            cursor: 6,
        })
    })

    it('keeps an empty user id a no-op', () => {
        expect(insertMentionToken('hi', '', 2, 2)).toEqual({
            body: 'hi',
            cursor: 2,
        })
    })
})

describe('tokenizeCommentBody', () => {
    it('returns no segments for an empty body', () => {
        expect(tokenizeCommentBody('')).toEqual([])
    })

    it('keeps plain text as one segment', () => {
        expect(tokenizeCommentBody('just words')).toEqual([
            { type: 'text', value: 'just words' },
        ])
    })

    it('recognises a token at the start and after whitespace only', () => {
        expect(tokenizeCommentBody('@u1 please check mail@host')).toEqual([
            { type: 'mention', value: '@u1', userId: 'u1' },
            { type: 'text', value: ' please check mail@host' },
        ])
    })

    it('splits several mentions with the text between them intact', () => {
        expect(tokenizeCommentBody('ping @u1 and @u_2-x, thanks')).toEqual([
            { type: 'text', value: 'ping ' },
            { type: 'mention', value: '@u1', userId: 'u1' },
            { type: 'text', value: ' and ' },
            { type: 'mention', value: '@u_2-x', userId: 'u_2-x' },
            { type: 'text', value: ', thanks' },
        ])
    })

    it('never treats markup as anything but text', () => {
        // `<b>@u1` is no mention at all (the token needs start-of-body or
        // whitespace before it, exactly as the server parses it), and with
        // the space the markup stays plain text segments around the token.
        expect(tokenizeCommentBody('<b>@u1</b>')).toEqual([
            { type: 'text', value: '<b>@u1</b>' },
        ])
        expect(tokenizeCommentBody('<b> @u1</b>')).toEqual([
            { type: 'text', value: '<b> ' },
            { type: 'mention', value: '@u1', userId: 'u1' },
            { type: 'text', value: '</b>' },
        ])
    })
})

describe('parseMentionIds', () => {
    it('deduplicates in first-use order and ignores prose @words after punctuation only per grammar', () => {
        expect(parseMentionIds('@u2 @u1 @u2 again')).toEqual(['u2', 'u1'])
    })

    it('finds none in plain text', () => {
        expect(parseMentionIds('no mentions here')).toEqual([])
    })
})

describe('commentBodyError', () => {
    it('refuses an empty or whitespace-only draft', () => {
        expect(commentBodyError('')).toBe('Write a comment first')
        expect(commentBodyError('  \n ')).toBe('Write a comment first')
    })

    it('accepts a normal draft and refuses an over-long one', () => {
        expect(commentBodyError('hello')).toBeNull()
        expect(commentBodyError('x'.repeat(4001))).toBe(
            'Comments are at most 4000 characters'
        )
    })
})

describe('author and excerpt labels', () => {
    it('names a former member for a deleted author, never an invented name', () => {
        expect(commentAuthorLabel({ author: null })).toBe('Former member')
        expect(
            commentAuthorLabel({
                author: { id: 'u1', name: 'Ada', email: 'ada@example.test' },
            })
        ).toBe('Ada')
    })

    it('collapses whitespace and cuts with an ellipsis', () => {
        expect(commentExcerpt('  a\n\n b  ')).toBe('a b')
        expect(commentExcerpt('abcdefghij klmnop', 10)).toBe('abcdefghi…')
    })
})

describe('unknown mention refusal', () => {
    const refusal = {
        code: 'COMMENT_MENTION_UNKNOWN',
        data: {
            code: 'comment_mention_unknown',
            mentionUserIds: ['ghost-1', 'ghost-2'],
        },
    }

    it('reads the offending ids from the typed payload', () => {
        expect(unknownMentionIds(refusal)).toEqual(['ghost-1', 'ghost-2'])
        expect(isMentionUnknownError(refusal)).toBe(true)
    })

    it('also honours the payload code alone', () => {
        expect(
            unknownMentionIds({
                data: {
                    code: 'comment_mention_unknown',
                    mentionUserIds: ['x'],
                },
            })
        ).toEqual(['x'])
    })

    it('reads nothing from other failures', () => {
        expect(unknownMentionIds(new Error('boom'))).toEqual([])
        expect(unknownMentionIds(null)).toEqual([])
        expect(isMentionUnknownError({ code: 'NOT_FOUND' })).toBe(false)
    })

    it('names every offender in one sentence', () => {
        expect(unknownMentionSentence(['a', 'b'])).toBe(
            'These mentions are not members of this project and were not notified: @a, @b. Remove them or mention a member instead.'
        )
    })
})
