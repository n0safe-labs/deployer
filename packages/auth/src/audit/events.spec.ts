import { describe, expect, it } from 'vitest'

import { AUTH_AUDIT_ACTIONS, authAuditEventSchema } from './events'

const SERVICE_ACCOUNT_ACTIONS = [
    'service-account-created',
    'service-account-revoked',
    'service-account-token-minted',
    'service-account-token-rotated',
    'service-account-token-revoked',
] as const

describe('auth audit action catalog', () => {
    it('catalogues and accepts every service-account lifecycle action', () => {
        for (const action of SERVICE_ACCOUNT_ACTIONS) {
            expect(AUTH_AUDIT_ACTIONS).toContain(action)
            expect(authAuditEventSchema.parse({ action }).action).toBe(action)
        }
    })
})
