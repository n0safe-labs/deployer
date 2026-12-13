import { describe, expect, it } from 'vitest'

import {
    parseResourceCommentMentionIds,
    resourceCommentBodySchema,
    resourceCommentCreateInputSchema,
    resourceCommentListInputSchema,
} from './shared'

/**
 * The mention grammar is a write-time boundary: a token the parser accepts is
 * a person the server must validate (and refuse if unknown), and a token it
 * ignores must never notify. These cases pin both halves.
 */
describe('resource comment body', () => {
    it('trims and bounds the body to 4000 chars', () => {
        expect(resourceCommentBodySchema.parse('  hi  ')).toBe('hi')
        expect(resourceCommentBodySchema.safeParse('   ').success).toBe(false)
        expect(resourceCommentBodySchema.safeParse('').success).toBe(false)
        expect(
            resourceCommentBodySchema.safeParse('x'.repeat(4001)).success
        ).toBe(false)
        expect(
            resourceCommentBodySchema.safeParse('x'.repeat(4000)).success
        ).toBe(true)
    })
})

describe('parseResourceCommentMentionIds', () => {
    it('reads @userId tokens at the start and after whitespace', () => {
        expect(
            parseResourceCommentMentionIds('@u1 look at @u-2 please')
        ).toEqual(['u1', 'u-2'])
    })

    it('deduplicates in first-use order', () => {
        expect(parseResourceCommentMentionIds('@b @a @b')).toEqual(['b', 'a'])
    })

    it('does not read an email-like fragment as a mention', () => {
        expect(
            parseResourceCommentMentionIds('mail me at a@b.example')
        ).toEqual([])
    })

    it('ignores a bare @ and display-name prose', () => {
        expect(parseResourceCommentMentionIds('hi @ there @Jane Doe')).toEqual([
            'Jane',
        ])
    })
})

describe('resource comment target refine', () => {
    const serviceId = '11111111-1111-4111-8111-111111111111'
    const projectId = '22222222-2222-4222-8222-222222222222'

    it('accepts a project-less incident', () => {
        expect(
            resourceCommentCreateInputSchema.safeParse({
                resourceKind: 'incident',
                resourceId: 'incident-42',
                body: 'looking',
            }).success
        ).toBe(true)
        expect(
            resourceCommentListInputSchema.safeParse({
                resourceKind: 'incident',
                resourceId: 'incident-42',
            }).success
        ).toBe(true)
    })

    it('rejects a project-less service, release or project comment', () => {
        for (const resourceKind of ['service', 'release', 'project'] as const) {
            expect(
                resourceCommentCreateInputSchema.safeParse({
                    resourceKind,
                    resourceId: serviceId,
                    body: 'hi',
                }).success
            ).toBe(false)
            expect(
                resourceCommentListInputSchema.safeParse({
                    resourceKind,
                    resourceId: serviceId,
                    projectId: null,
                }).success
            ).toBe(false)
        }
    })

    it('accepts the same targets with a project', () => {
        expect(
            resourceCommentCreateInputSchema.safeParse({
                projectId,
                resourceKind: 'service',
                resourceId: serviceId,
                body: 'hi @u1',
                mentionUserIds: ['u2'],
            }).success
        ).toBe(true)
    })

    it('applies the page defaults', () => {
        const parsed = resourceCommentListInputSchema.parse({
            projectId,
            resourceKind: 'project',
            resourceId: projectId,
        })
        expect(parsed).toMatchObject({ page: 1, pageSize: 20 })
    })
})
