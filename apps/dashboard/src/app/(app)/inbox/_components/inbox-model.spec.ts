import { describe, expect, it } from 'vitest'

import {
    approvalAction,
    approvalFacts,
    snoozeUntil,
    sourceWords,
} from './inbox-model'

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
