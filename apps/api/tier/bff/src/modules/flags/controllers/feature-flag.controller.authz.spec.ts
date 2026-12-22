import { describe, expect, it } from 'vitest'

import { auditModules } from '@deployer/shared/server'

import { FeatureFlagController } from './feature-flag.controller'

/**
 * The flag controller's scheduled-change procedures keep the same access
 * declaration shape as the existing ones: every procedure carries exactly one
 * auth gate and delegates authority to the service where a delegate may act.
 */
const mounted = {
    controllers: {
        values: () => [
            {
                instance: new FeatureFlagController(),
                metatype: FeatureFlagController,
            },
        ],
    },
}

const { audit, unauditable } = auditModules([mounted])

describe('FeatureFlagController access declarations', () => {
    it('audits every implemented procedure without ambiguity', () => {
        expect(unauditable).toEqual([])
        expect(audit.undeclared).toEqual([])
        expect(audit.ambiguous).toEqual([])
    })

    it('covers the flag and schedule procedures', () => {
        for (const method of [
            'list',
            'get',
            'create',
            'update',
            'delete',
            'evaluate',
            'events',
            'schedule',
            'schedules',
            'approve',
            'reject',
            'cancel',
            'listDue',
            'listDelegations',
            'createDelegation',
            'revokeDelegation',
        ]) {
            expect(
                audit.declared.some((path) => path.includes(method)),
                `missing declared access for ${method}`
            ).toBe(true)
        }
        expect(audit.declared.length).toBeGreaterThanOrEqual(16)
    })
})
