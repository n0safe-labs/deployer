import { describe, expect, it } from 'vitest'

import { environmentTriggerSchema } from '@deployer/contracts-common'

describe('environmentTriggerSchema (PROJ-072)', () => {
    it('rejects a branch trigger with no pattern it could match', () => {
        const result = environmentTriggerSchema.safeParse({
            source: 'branch',
        })

        expect(result.success).toBe(false)
    })

    it('accepts a branch trigger with a pattern', () => {
        const result = environmentTriggerSchema.safeParse({
            source: 'branch',
            sourceBranch: 'feat/*',
            destroyOnMerge: true,
        })

        expect(result.success).toBe(true)
    })

    it('rejects a schedule trigger with no cron expression', () => {
        const result = environmentTriggerSchema.safeParse({
            source: 'schedule',
        })

        expect(result.success).toBe(false)
    })

    it('accepts the pull-request and manual sources', () => {
        expect(
            environmentTriggerSchema.safeParse({ source: 'pull-request' })
                .success
        ).toBe(true)
        expect(
            environmentTriggerSchema.safeParse({ source: 'manual' }).success
        ).toBe(true)
    })

    it('rejects unknown keys instead of storing an unread field', () => {
        const result = environmentTriggerSchema.safeParse({
            source: 'pull-request',
            branchPatern: 'main',
        })

        expect(result.success).toBe(false)
    })
})
