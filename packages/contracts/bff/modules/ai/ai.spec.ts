import { describe, expect, it } from 'vitest'

import { aiSuggestInputSchema } from './ai'

/**
 * The three request shapes, as the contract enforces them.
 *
 * A client is not a validator: these refinements are what stops "summarize this
 * incident" from arriving with a release id, and what keeps the server from
 * having to choose between two references. The service re-checks the shape, but
 * a bad request should never reach it.
 */
describe('the AI suggest input', () => {
    it('accepts an incident summary with only an incident', () => {
        const result = aiSuggestInputSchema.safeParse({
            kind: 'incident_summary',
            incidentId: 'service:1@1700000000000',
            question: 'What happened?',
        })
        expect(result.success).toBe(true)
    })

    it('rejects an incident summary without an incident', () => {
        const result = aiSuggestInputSchema.safeParse({
            kind: 'incident_summary',
        })
        expect(result.success).toBe(false)
    })

    it('rejects an incident summary that also names a release', () => {
        const result = aiSuggestInputSchema.safeParse({
            kind: 'incident_summary',
            incidentId: 'service:1@1700000000000',
            releaseId: '11111111-1111-4111-8111-111111111111',
        })
        expect(result.success).toBe(false)
    })

    it('accepts a failure explanation by release', () => {
        expect(
            aiSuggestInputSchema.safeParse({
                kind: 'failure_explanation',
                releaseId: '11111111-1111-4111-8111-111111111111',
            }).success
        ).toBe(true)
    })

    it('accepts a failure explanation by excerpt', () => {
        expect(
            aiSuggestInputSchema.safeParse({
                kind: 'failure_explanation',
                logExcerpt: 'line 1\nline 2',
            }).success
        ).toBe(true)
    })

    it('rejects a failure explanation with both or neither reference', () => {
        expect(
            aiSuggestInputSchema.safeParse({
                kind: 'failure_explanation',
                releaseId: '11111111-1111-4111-8111-111111111111',
                logExcerpt: 'line',
            }).success
        ).toBe(false)
        expect(
            aiSuggestInputSchema.safeParse({
                kind: 'failure_explanation',
            }).success
        ).toBe(false)
    })

    it('requires exactly one reference for a runbook step', () => {
        expect(
            aiSuggestInputSchema.safeParse({
                kind: 'runbook_step',
                incidentId: 'service:1@1700000000000',
            }).success
        ).toBe(true)
        expect(
            aiSuggestInputSchema.safeParse({
                kind: 'runbook_step',
                incidentId: 'service:1@1700000000000',
                releaseId: '11111111-1111-4111-8111-111111111111',
            }).success
        ).toBe(false)
        expect(
            aiSuggestInputSchema.safeParse({ kind: 'runbook_step' }).success
        ).toBe(false)
    })

    it('bounds the question and the excerpt', () => {
        expect(
            aiSuggestInputSchema.safeParse({
                kind: 'incident_summary',
                incidentId: 'service:1@1700000000000',
                question: 'x'.repeat(2_001),
            }).success
        ).toBe(false)
        expect(
            aiSuggestInputSchema.safeParse({
                kind: 'failure_explanation',
                logExcerpt: 'x'.repeat(12_001),
            }).success
        ).toBe(false)
    })
})
