import { describe, expect, it } from 'vitest'

import {
    areActionsEditable,
    checkApproval,
    checkDraftTransition,
    checkPublish,
    completedAtFor,
    isPostmortemEditable,
    missingApprovalFields,
    toPostmortem,
    toPostmortemSummary,
    validateActionFields,
    validatePostmortemFields,
    type PostmortemActionRecord,
    type PostmortemRecord,
} from './incident-postmortem.model'

const record = (
    overrides: Partial<PostmortemRecord> = {}
): PostmortemRecord => ({
    id: '11111111-1111-4111-8111-111111111111',
    incidentId: 'service:22222222-2222-4222-8222-222222222222@1764547200000',
    resourceKey: 'service:22222222-2222-4222-8222-222222222222',
    status: 'draft',
    title: null,
    summary: null,
    rootCause: null,
    impact: null,
    detection: null,
    contributingFactors: [],
    lessons: [],
    timeline: [],
    createdBy: 'user-1',
    updatedBy: 'user-1',
    approvedBy: null,
    approvedAt: null,
    publishedAt: null,
    rowVersion: 1,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
})

const action = (
    overrides: Partial<PostmortemActionRecord> = {}
): PostmortemActionRecord => ({
    id: '33333333-3333-4333-8333-333333333333',
    postmortemId: '11111111-1111-4111-8111-111111111111',
    position: 0,
    title: 'Add the probe to the runbook',
    description: null,
    ownerUserId: 'user-2',
    ownerLabel: null,
    priority: 'medium',
    status: 'open',
    dueAt: null,
    completedAt: null,
    createdBy: 'user-1',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
})

describe('postmortem state machine', () => {
    it('allows draft → in_review and in_review → draft, and nothing else through update', () => {
        expect(checkDraftTransition('draft', 'in_review')).toEqual({ ok: true })
        expect(checkDraftTransition('in_review', 'draft')).toEqual({ ok: true })
        expect(checkDraftTransition('in_review', 'in_review')).toEqual({
            ok: true,
        })

        const approved = checkDraftTransition('approved', 'in_review')
        expect(approved.ok).toBe(false)
        const published = checkDraftTransition('published', 'draft')
        expect(published.ok).toBe(false)
    })

    it('never approves from draft or published', () => {
        expect(checkApproval('in_review')).toEqual({ ok: true })
        expect(checkApproval('draft').ok).toBe(false)
        expect(checkApproval('approved').ok).toBe(false)
        expect(checkApproval('published').ok).toBe(false)
    })

    it('never publishes before approval', () => {
        expect(checkPublish('approved')).toEqual({ ok: true })
        expect(checkPublish('draft').ok).toBe(false)
        expect(checkPublish('in_review').ok).toBe(false)
        expect(checkPublish('published').ok).toBe(false)
    })

    it('requires a summary and a root cause before approval', () => {
        expect(
            missingApprovalFields({ summary: null, rootCause: null })
        ).toEqual(['summary', 'root cause'])
        expect(
            missingApprovalFields({ summary: '   ', rootCause: 'disk' })
        ).toEqual(['summary'])
        expect(
            missingApprovalFields({ summary: 'disk filled', rootCause: 'disk' })
        ).toEqual([])
    })

    it('edits content only before approval, but action items until publication', () => {
        expect(isPostmortemEditable('draft')).toBe(true)
        expect(isPostmortemEditable('in_review')).toBe(true)
        expect(isPostmortemEditable('approved')).toBe(false)
        expect(isPostmortemEditable('published')).toBe(false)
        expect(areActionsEditable('approved')).toBe(true)
        expect(areActionsEditable('published')).toBe(false)
    })
})

describe('action completion', () => {
    it('records the first completion time and keeps it while done', () => {
        expect(
            completedAtFor({
                status: 'done',
                previous: null,
                now: '2026-12-02T10:00:00.000Z',
            })
        ).toBe('2026-12-02T10:00:00.000Z')
        expect(
            completedAtFor({
                status: 'done',
                previous: '2026-12-02T10:00:00.000Z',
                now: '2026-12-03T10:00:00.000Z',
            })
        ).toBe('2026-12-02T10:00:00.000Z')
    })

    it('clears the completion time when reopened or cancelled', () => {
        expect(
            completedAtFor({
                status: 'open',
                previous: '2026-12-02T10:00:00.000Z',
                now: '2026-12-03T10:00:00.000Z',
            })
        ).toBeNull()
        expect(
            completedAtFor({
                status: 'cancelled',
                previous: null,
                now: '2026-12-03T10:00:00.000Z',
            })
        ).toBeNull()
    })
})

describe('bounded fields', () => {
    it('answers every oversize field, not just the first', () => {
        const problems = validatePostmortemFields({
            title: 'x'.repeat(201),
            summary: 'y'.repeat(20_001),
            contributingFactors: Array.from({ length: 51 }, () => 'factor'),
        })

        expect(problems).toHaveLength(3)
        expect(problems.join(' ')).toMatch(/title/i)
        expect(problems.join(' ')).toMatch(/summary/i)
        expect(problems.join(' ')).toMatch(/contributing factors/i)
    })

    it('accepts a document inside every bound', () => {
        expect(
            validatePostmortemFields({
                title: 'Database exhaustion',
                summary: 'The primary filled its volume.',
                rootCause: 'A log rotation never ran.',
                contributingFactors: ['No disk alert'],
                lessons: ['Alert on volume growth'],
                timeline: [{ at: '2026-12-01T00:00:00.000Z', label: 'Paged' }],
            })
        ).toEqual([])
    })

    it('bounds one action item and its owner label', () => {
        expect(
            validateActionFields({
                title: 'x'.repeat(201),
                description: 'y'.repeat(4001),
                ownerLabel: 'z'.repeat(201),
            })
        ).toHaveLength(3)
        expect(
            validateActionFields({
                title: 'Rotate the logs',
                description: 'Weekly.',
                ownerLabel: 'Platform',
            })
        ).toEqual([])
    })
})

describe('projections', () => {
    it('counts all and open action items for the incident detail link', () => {
        const summary = toPostmortemSummary(record({ status: 'in_review' }), [
            action({ status: 'open' }),
            action({
                id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
                status: 'done',
            }),
            action({
                id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
                status: 'in_progress',
            }),
        ])

        expect(summary).toMatchObject({
            status: 'in_review',
            actionCount: 3,
            openActionCount: 2,
        })
    })

    it('normalises stored nulls to empty text and orders actions by position', () => {
        const view = toPostmortem(
            record({ summary: null, rootCause: 'disk full' }),
            [
                action({
                    id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
                    position: 2,
                }),
                action({
                    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
                    position: 1,
                }),
            ],
            'deployment.failed on api'
        )

        expect(view.title).toBe('deployment.failed on api')
        expect(view.summary).toBe('')
        expect(view.rootCause).toBe('disk full')
        expect(view.actions.map((entry) => entry.position)).toEqual([1, 2])
    })

    it('keeps an empty contributor list a real empty list', () => {
        const view = toPostmortem(record(), [], 'Incident')
        expect(view.contributingFactors).toEqual([])
        expect(view.lessons).toEqual([])
        expect(view.timeline).toEqual([])
    })
})
