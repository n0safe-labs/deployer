import { describe, expect, it } from 'vitest'

import type { InboxBell } from '@deployer/bff-contracts'

import {
    approvalAction,
    approvalFacts,
    bellSummary,
    kindWord,
    severityFilterValue,
    snoozeUntil,
    sourceFilterLabel,
    sourceWords,
} from './inbox-model'

const bell = (overrides: Partial<InboxBell> = {}): InboxBell => ({
    unseen: 3,
    blocking: 1,
    action: 2,
    byKind: { deployment: 1, incident: 1, access_review: 1 },
    generatedAt: '2026-12-13T12:00:00.000Z',
    notChecked: [],
    ...overrides,
})

describe('snoozeUntil', () => {
    it('adds whole hours to the clock it is given', () => {
        expect(snoozeUntil(new Date('2026-11-17T10:00:00.000Z'), 4)).toBe(
            '2026-11-17T14:00:00.000Z'
        )
    })
})

describe('sourceWords', () => {
    it('names sources in the operator’s words', () => {
        expect(sourceWords(['approvals', 'ingress'])).toEqual([
            'approval requests',
            'the public edge and mesh',
        ])
    })

    it('names the v2 families too', () => {
        expect(
            sourceWords(['incidents', 'access_reviews', 'deliveries'])
        ).toEqual(['incidents', 'access reviews', 'notification deliveries'])
    })
})

describe('inbox filters', () => {
    it('labels the source filters and maps `all` to no filter', () => {
        expect(sourceFilterLabel('access_reviews')).toBe('Access reviews')
        expect(sourceFilterLabel('events')).toBe('Service events')
    })

    it('maps severity `all` to undefined and keeps the two levels', () => {
        expect(severityFilterValue('all')).toBeUndefined()
        expect(severityFilterValue('blocking')).toBe('blocking')
    })

    it('labels every v2 kind', () => {
        expect(kindWord('incident')).toBe('Incident')
        expect(kindWord('access_review')).toBe('Access review')
        expect(kindWord('delivery_failure')).toBe('Notification delivery')
        expect(kindWord('service')).toBe('Service')
    })
})

describe('bellSummary', () => {
    it('counts unseen work and both severities in one sentence', () => {
        expect(bellSummary(bell())).toBe('3 new · 1 blocking · 2 need action')
    })

    it('says nothing is new without a zero-work sentence', () => {
        expect(bellSummary(bell({ unseen: 0, blocking: 0, action: 0 }))).toBe(
            'Nothing new'
        )
    })

    it('names a source that did not answer instead of hiding it', () => {
        expect(bellSummary(bell({ notChecked: ['incidents'] }))).toContain(
            'not checked: incidents'
        )
    })
})

describe('approvalAction', () => {
    it('falls back to the raw capability for an unmapped one', () => {
        expect(approvalAction('deployment:trigger')).toBe(
            'Deploy or change a deployment of'
        )
        expect(approvalAction('mesh:operate')).toBe('Use mesh:operate on')
    })
})

describe('approvalFacts', () => {
    it('puts known keys first and keeps unknown ones', () => {
        expect(
            approvalFacts({ other: 'x', environment: 'production', gone: null })
        ).toEqual([
            { label: 'Environment', value: 'production' },
            { label: 'other', value: 'x' },
        ])
    })
})
