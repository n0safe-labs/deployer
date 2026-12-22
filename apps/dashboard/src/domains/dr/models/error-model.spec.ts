import { describe, expect, it } from 'vitest'

import { copy } from '../copy'
import {
    failoverErrorView,
    failoverErrorMessage,
    isFailoverConflictError,
    isFailoverRefusedError,
} from './error-model'

const REFUSAL = {
    code: 'dns_switch_unavailable',
    dependency: 'global-dns-switch',
    reason: 'No real global DNS switch is configured.',
    manualPath:
        'docs/feature-wave/B05-dr-runbook.md §6 Multi-region failover (manual)',
}

const CONFLICT = {
    code: 'execution_in_progress',
    reason: 'An active failover execution already exists for this environment.',
    existingExecutionId: '44444444-4444-4444-8444-444444444444',
    existingDrillId: null,
}

describe('failover error mapping', () => {
    it('maps a 424 FAILOVER_REFUSED error to the exact refusal with manual path', () => {
        const view = failoverErrorView({
            code: 'FAILOVER_REFUSED',
            status: 424,
            message: `${REFUSAL.code}: ${REFUSAL.reason} Manual path: ${REFUSAL.manualPath}`,
            data: REFUSAL,
        })
        expect(view.kind).toBe('refused')
        if (view.kind !== 'refused') return
        expect(view.title).toBe(copy.errors.refusedTitle)
        expect(view.refusal).toMatchObject({
            code: REFUSAL.code,
            dependency: REFUSAL.dependency,
            reason: REFUSAL.reason,
            manualPath: REFUSAL.manualPath,
            title: 'Refused: dns_switch_unavailable',
            dependencyLabel: 'Dependency: global-dns-switch',
        })
        expect(
            isFailoverRefusedError({ code: 'FAILOVER_REFUSED', data: REFUSAL })
        ).toBe(true)
        expect(
            isFailoverConflictError({ code: 'FAILOVER_REFUSED', data: REFUSAL })
        ).toBe(false)
    })

    it('recognises a status-only 424 and keeps the payload fields', () => {
        const view = failoverErrorView({ status: 424, data: REFUSAL })
        expect(view.kind).toBe('refused')
        if (view.kind !== 'refused') return
        expect(view.refusal.manualPath).toBe(REFUSAL.manualPath)
        expect(view.refusal.reason).toBe(REFUSAL.reason)
    })

    it('falls back to the runbook path when a refusal payload is incomplete', () => {
        const view = failoverErrorView({
            code: 'FAILOVER_REFUSED',
            data: {
                code: 'target_region_unavailable',
                dependency: 'region:us-1',
                reason: 'No node in us-1.',
            },
        })
        expect(view.kind).toBe('refused')
        if (view.kind !== 'refused') return
        expect(view.refusal.manualPath).toBe(
            'docs/feature-wave/B05-dr-runbook.md'
        )
    })

    it('maps a 409 FAILOVER_CONFLICT error with existing execution and drill ids', () => {
        const view = failoverErrorView({
            code: 'FAILOVER_CONFLICT',
            status: 409,
            message: CONFLICT.reason,
            data: {
                ...CONFLICT,
                existingDrillId: '55555555-5555-4555-8555-555555555555',
            },
        })
        expect(view.kind).toBe('conflict')
        if (view.kind !== 'conflict') return
        expect(view.title).toBe(copy.errors.conflictTitle)
        expect(view.message).toBe(CONFLICT.reason)
        expect(view.conflict).toMatchObject({
            code: CONFLICT.code,
            reason: CONFLICT.reason,
            existingExecutionId: CONFLICT.existingExecutionId,
            existingDrillId: '55555555-5555-4555-8555-555555555555',
            title: 'Conflict: execution_in_progress',
            existingExecutionLabel: `Existing execution: ${CONFLICT.existingExecutionId}`,
            existingDrillLabel:
                'Existing drill: 55555555-5555-4555-8555-555555555555',
        })
        expect(
            isFailoverConflictError({ status: 409, message: 'conflict' })
        ).toBe(true)
        expect(
            isFailoverRefusedError({ status: 409, message: 'conflict' })
        ).toBe(false)
    })

    it('maps a bare 409 without a payload to a conflict with the message', () => {
        const view = failoverErrorView({
            status: 409,
            message: 'Only planned drills can run.',
        })
        expect(view.kind).toBe('conflict')
        if (view.kind !== 'conflict') return
        expect(view.conflict.code).toBe('FAILOVER_CONFLICT')
        expect(view.conflict.reason).toBe('Only planned drills can run.')
        expect(view.conflict.existingExecutionId).toBeNull()
        expect(view.conflict.existingDrillId).toBeNull()
    })

    it('maps unexpected errors and non-objects to an honest generic error', () => {
        const error = new Error('The API did not answer.')
        const view = failoverErrorView(error)
        expect(view).toMatchObject({
            kind: 'other',
            title: copy.errors.otherTitle,
            message: 'The API did not answer.',
        })
        expect(failoverErrorMessage(error)).toBe('The API did not answer.')
        expect(failoverErrorView(null)).toMatchObject({
            kind: 'other',
            message: copy.errors.generic,
        })
        expect(failoverErrorView('plain text')).toMatchObject({
            kind: 'other',
            message: 'plain text',
        })
    })

    it('accepts an envelope-shaped error whose payload sits under data.data', () => {
        const view = failoverErrorView({
            data: {
                status: 424,
                code: 'FAILOVER_REFUSED',
                data: REFUSAL,
            },
        })
        expect(view.kind).toBe('refused')
        if (view.kind !== 'refused') return
        expect(view.refusal.code).toBe(REFUSAL.code)
        expect(view.refusal.manualPath).toBe(REFUSAL.manualPath)
    })
})
