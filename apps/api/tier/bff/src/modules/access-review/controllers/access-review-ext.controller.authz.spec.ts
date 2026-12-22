import { describe, expect, it } from 'vitest'

import { auditModules } from '@deployer/shared/server'

import { AccessReviewExtController } from './access-review-ext.controller'

const mounted = {
    controllers: {
        values: () => [
            {
                instance: new AccessReviewExtController(),
                metatype: AccessReviewExtController,
            },
        ],
    },
}

const { audit, unauditable } = auditModules([mounted])

describe('AccessReviewExtController access declarations', () => {
    it('audits every implemented procedure without ambiguity', () => {
        expect(unauditable).toEqual([])
        expect(audit.undeclared).toEqual([])
        expect(audit.ambiguous).toEqual([])
    })

    it('covers reminder settings, assignments and the reviewer token routes', () => {
        for (const method of [
            'getReminderSettings',
            'updateReminderSettings',
            'listAssignments',
            'createAssignment',
            'revokeAssignment',
            'reviewerSession',
            'reviewerDecide',
        ]) {
            expect(
                audit.declared.some((path) => path.includes(method)),
                `missing declared access for ${method}`
            ).toBe(true)
        }
    })
})
