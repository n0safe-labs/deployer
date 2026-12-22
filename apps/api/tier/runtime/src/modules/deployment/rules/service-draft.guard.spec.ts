import { describe, expect, it } from 'vitest'

import { DeploymentRefused } from '../../../core/runtime.errors'

import {
    assertServiceNotDraft,
    evaluateServiceDraftGate,
    isServiceDraft,
    SERVICE_DRAFT_REASON,
    SERVICE_DRAFT_REFUSAL_CODE,
    serviceDraftRefusal,
} from './service-draft.guard'

describe('service draft guard', () => {
    it('recognizes only the draft state', () => {
        expect(isServiceDraft('draft')).toBe(true)
        expect(isServiceDraft('active')).toBe(false)
        expect(isServiceDraft(null)).toBe(false)
        expect(isServiceDraft(undefined)).toBe(false)
    })

    it('builds a typed DeploymentRefused with the explicit service_draft code', () => {
        const error = serviceDraftRefusal()

        expect(error).toBeInstanceOf(DeploymentRefused)
        expect(error.code).toBe(SERVICE_DRAFT_REFUSAL_CODE)
        expect(error.code).toBe('service_draft')
        expect(error.reason).toBe(SERVICE_DRAFT_REASON)
    })

    it('asserts non-draft and throws the typed refusal for draft', () => {
        expect(() => {
            assertServiceNotDraft('active')
        }).not.toThrow()
        expect(() => {
            assertServiceNotDraft(null)
        }).not.toThrow()
        expect(() => {
            assertServiceNotDraft(undefined)
        }).not.toThrow()
        expect(() => {
            assertServiceNotDraft('draft')
        }).toThrow(DeploymentRefused)
        try {
            assertServiceNotDraft('draft')
        } catch (error) {
            expect(error).toBeInstanceOf(DeploymentRefused)
            expect((error as DeploymentRefused).code).toBe('service_draft')
            expect((error as DeploymentRefused).reason).toBe(
                SERVICE_DRAFT_REASON
            )
        }
    })

    it('evaluates each surface gate with an explicit draft refusal', () => {
        expect(
            evaluateServiceDraftGate({ surface: 'queue', state: 'active' })
        ).toEqual({ allowed: true })
        expect(
            evaluateServiceDraftGate({ surface: 'scale', state: null })
        ).toEqual({ allowed: true })
        expect(
            evaluateServiceDraftGate({ surface: 'deploy', state: undefined })
        ).toEqual({ allowed: true })
        expect(
            evaluateServiceDraftGate({ surface: 'deploy_hook', state: 'draft' })
        ).toEqual({
            allowed: false,
            code: 'service_draft',
            reason: SERVICE_DRAFT_REASON,
            surface: 'deploy_hook',
        })
    })
})
