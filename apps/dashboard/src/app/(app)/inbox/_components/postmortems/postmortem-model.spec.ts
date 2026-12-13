import { describe, expect, it } from 'vitest'

import type { InboxIncidentPostmortemSummary } from '@deployer/bff-contracts'

import {
    actionCountWords,
    actionStatusMark,
    canApprove,
    canEdit,
    canEditActions,
    canPublish,
    canSendBack,
    canSubmitForReview,
    joinList,
    missingApprovalFields,
    postmortemPath,
    postmortemStatusMark,
    priorityWord,
    splitList,
} from './postmortem-model'

const summary = (
    overrides: Partial<InboxIncidentPostmortemSummary> = {}
): InboxIncidentPostmortemSummary => ({
    status: 'draft',
    title: 'Outage postmortem',
    actionCount: 0,
    openActionCount: 0,
    approvedAt: null,
    publishedAt: null,
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
})

describe('postmortem gating', () => {
    it('offers content edits only before approval', () => {
        expect(canEdit('draft')).toBe(true)
        expect(canEdit('in_review')).toBe(true)
        expect(canEdit('approved')).toBe(false)
        expect(canEdit('published')).toBe(false)
    })

    it('offers each transition only from its state', () => {
        expect(canSubmitForReview('draft')).toBe(true)
        expect(canSubmitForReview('in_review')).toBe(false)
        expect(canSendBack('in_review')).toBe(true)
        expect(canApprove('in_review')).toBe(true)
        expect(canApprove('draft')).toBe(false)
        expect(canPublish('approved')).toBe(true)
        expect(canPublish('in_review')).toBe(false)
    })

    it('freezes action items only at publication', () => {
        expect(canEditActions('draft')).toBe(true)
        expect(canEditActions('in_review')).toBe(true)
        expect(canEditActions('approved')).toBe(true)
        expect(canEditActions('published')).toBe(false)
    })

    it('names the fields approval still needs', () => {
        expect(missingApprovalFields({ summary: ' ', rootCause: '' })).toEqual([
            'a summary',
            'a root cause',
        ])
        expect(
            missingApprovalFields({ summary: 'disk', rootCause: 'logs' })
        ).toEqual([])
    })
})

describe('postmortem presentation', () => {
    it('marks every status with a word and a tone', () => {
        expect(postmortemStatusMark('draft')).toEqual({
            tone: 'idle',
            word: 'Draft',
        })
        expect(postmortemStatusMark('in_review')).toEqual({
            tone: 'motion',
            word: 'In review',
        })
        expect(postmortemStatusMark('approved')).toEqual({
            tone: 'live',
            word: 'Approved',
        })
        expect(postmortemStatusMark('published')).toEqual({
            tone: 'live',
            word: 'Published',
        })
    })

    it('marks action statuses and names priorities', () => {
        expect(actionStatusMark('in_progress').word).toBe('In progress')
        expect(actionStatusMark('done').tone).toBe('live')
        expect(actionStatusMark('cancelled').tone).toBe('idle')
        expect(priorityWord('urgent')).toBe('Urgent')
    })

    it('counts follow-ups in the operator’s words', () => {
        expect(actionCountWords(summary())).toBe('No action items')
        expect(
            actionCountWords(summary({ actionCount: 1, openActionCount: 0 }))
        ).toBe('1 action item, all closed')
        expect(
            actionCountWords(summary({ actionCount: 3, openActionCount: 2 }))
        ).toBe('3 action items, 2 open')
    })

    it('encodes the incident id in the document route', () => {
        expect(postmortemPath('service:abc@1764547200000')).toBe(
            '/inbox/incidents/service%3Aabc%401764547200000/postmortem'
        )
    })

    it('turns editor lines into list entries, dropping blanks', () => {
        expect(splitList('one\n\n  two  \nthree')).toEqual([
            'one',
            'two',
            'three',
        ])
        expect(joinList(['one', 'two'])).toBe('one\ntwo')
        expect(splitList(joinList(['one', 'two']))).toEqual(['one', 'two'])
    })
})
