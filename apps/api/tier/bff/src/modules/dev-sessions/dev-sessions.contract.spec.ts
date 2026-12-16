import { describe, expect, it } from 'vitest'

import {
    devSessionsBffContract,
    devSessionsHistoryInputSchema,
} from '@deployer/bff-contracts/modules/dev-sessions'

describe('BFF dev-session history contract', () => {
    it('validates a bounded one-session history query', () => {
        expect(
            devSessionsHistoryInputSchema.safeParse({
                serviceId: 'svc-1',
                sessionId: 's1',
                limit: 500,
            }).success
        ).toBe(true)
        expect(
            devSessionsHistoryInputSchema.safeParse({
                serviceId: 'svc-1',
                sessionId: 's1',
                limit: 501,
            }).success
        ).toBe(false)
        expect(
            devSessionsHistoryInputSchema.safeParse({
                serviceId: '',
                sessionId: 's1',
            }).success
        ).toBe(false)
        expect(devSessionsBffContract.history).toBeDefined()
    })
})
