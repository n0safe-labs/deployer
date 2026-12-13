import { describe, expect, it } from 'vitest'

import {
    releaseSetRollbackResultSchema,
    releaseTriggerInputSchema,
} from '@deployer/bff-contracts'

const SERVICE = '11111111-1111-4111-8111-111111111111'
const ENVIRONMENT = '22222222-2222-4222-8222-222222222222'

describe('release trigger contract', () => {
    it('requires an environment: omission is not an implicit production release', () => {
        const omitted = releaseTriggerInputSchema.safeParse({
            serviceId: SERVICE,
        })
        expect(omitted.success).toBe(false)

        const explicit = releaseTriggerInputSchema.safeParse({
            serviceId: SERVICE,
            environmentId: ENVIRONMENT,
        })
        expect(explicit.success).toBe(true)
    })
})

describe('release-set rollback result contract', () => {
    it('carries the rollback deployment state and an in-progress verdict', () => {
        const parsed = releaseSetRollbackResultSchema.parse({
            releaseSetId: 'set-1',
            status: 'in_progress',
            rolledBack: [
                {
                    serviceId: SERVICE,
                    deploymentId: 'deployment-old',
                    targetId: 'target-2',
                    releaseId: 'release-3',
                    status: 'awaiting_approval',
                },
            ],
            failed: [],
            message: 'Rollback started.',
        })
        expect(parsed.rolledBack[0]?.status).toBe('awaiting_approval')
        expect(parsed.status).toBe('in_progress')
    })

    it('accepts an older runtime entry without a state (console treats it as started)', () => {
        const parsed = releaseSetRollbackResultSchema.parse({
            releaseSetId: 'set-1',
            status: 'succeeded',
            rolledBack: [
                {
                    serviceId: SERVICE,
                    deploymentId: 'deployment-old',
                    targetId: 'target-2',
                    releaseId: 'release-3',
                },
            ],
            failed: [],
            message: 'Rollback started.',
        })
        expect(parsed.rolledBack[0]?.status).toBeUndefined()
    })
})
