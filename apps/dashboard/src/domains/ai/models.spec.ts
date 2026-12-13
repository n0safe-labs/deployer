import { describe, expect, it } from 'vitest'

import {
    aiKindLabel,
    aiRefusalCopy,
    aiRefusalFromError,
    costText,
    isAiKind,
    referenceWords,
    suggestionStatusMark,
    tokenText,
} from './models'

describe('the assistant vocabulary', () => {
    it('maps the three contract kinds to the operator words', () => {
        expect(aiKindLabel('incident_summary')).toBe('Incident summary')
        expect(aiKindLabel('failure_explanation')).toBe('Failure explanation')
        expect(aiKindLabel('runbook_step')).toBe('Runbook step')
        expect(aiKindLabel('something_else')).toBe('something_else')
    })

    it('narrows a control value to a contract kind', () => {
        expect(isAiKind('incident_summary')).toBe(true)
        expect(isAiKind('runbook_step')).toBe(true)
        expect(isAiKind('deploy_now')).toBe(false)
        expect(isAiKind('')).toBe(false)
    })

    it('names a reference without inventing one', () => {
        expect(referenceWords({ incidentId: 'inc-1' })).toBe('this incident')
        expect(referenceWords({ releaseId: 'rel-1' })).toBe('this deployment')
        expect(referenceWords({})).toBe('no reference')
    })

    it('states a status in a word and a tone', () => {
        expect(suggestionStatusMark('succeeded')).toEqual({
            tone: 'live',
            word: 'Answer recorded',
        })
        expect(suggestionStatusMark('refused').word).toBe('Refused')
        expect(suggestionStatusMark('failed').tone).toBe('fault')
    })
})

describe('the refusal vocabulary', () => {
    it('recognises the typed codes on an ORPC error', () => {
        expect(aiRefusalFromError({ code: 'AI_DISABLED' })).toBe('ai_disabled')
        expect(
            aiRefusalFromError({ data: { code: 'AI_NOT_CONFIGURED' } })
        ).toBe('ai_not_configured')
        expect(
            aiRefusalFromError({
                code: 'AI_PROVIDER_FAILED',
                data: { reason: 'ai_provider_failed' },
            })
        ).toBe('ai_provider_failed')
        expect(
            aiRefusalFromError({ message: 'ai_provider_failed: timeout' })
        ).toBe('ai_provider_failed')
        expect(aiRefusalFromError({ code: 'INTERNAL' })).toBeNull()
        expect(aiRefusalFromError(null)).toBeNull()
    })

    it('recognises the offline refusal in the same vocabulary', () => {
        expect(aiRefusalFromError({ code: 'OFFLINE_READ_ONLY' })).toBe(
            'offline_read_only'
        )
        expect(
            aiRefusalFromError({ data: { code: 'offline_read_only' } })
        ).toBe('offline_read_only')
        expect(aiRefusalCopy('offline_read_only').body).toContain(
            'offline and read-only'
        )
    })

    it('has plain copy for every known refusal', () => {
        for (const code of [
            'ai_not_configured',
            'ai_disabled',
            'ai_provider_failed',
            'provider_failed',
            'provider_refusal',
            'ai_input_too_large',
        ]) {
            const copy = aiRefusalCopy(code)
            expect(copy.title.length).toBeGreaterThan(0)
            expect(copy.body.length).toBeGreaterThan(0)
        }
    })
})

describe('null usage is not a zero', () => {
    it('says "Not recorded" for unknown tokens and cost', () => {
        expect(tokenText(null)).toBe('Not recorded')
        expect(tokenText(undefined)).toBe('Not recorded')
        expect(tokenText(1200)).toBe('1,200')
        expect(costText(null)).toBe('Not recorded')
        expect(costText(undefined)).toBe('Not recorded')
    })

    it('still shows a real zero cost as a measured zero', () => {
        expect(costText(0)).toBe('$0')
        expect(costText(0.0123)).toBe('$0.0123')
    })
})
