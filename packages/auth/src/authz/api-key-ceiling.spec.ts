import { describe, expect, it } from 'vitest'

import { cappedApiKeyRole } from './api-key-ceiling'

describe('cappedApiKeyRole', () => {
    it('downgrades a key below its owner', () => {
        expect(cappedApiKeyRole('superAdmin', 'viewer')).toBe('viewer')
        expect(cappedApiKeyRole('admin', 'operator')).toBe('operator')
    })

    it('never widens the owner', () => {
        expect(cappedApiKeyRole('viewer', 'superAdmin')).toBeNull()
        expect(cappedApiKeyRole('viewer', 'viewer')).toBeNull()
    })

    it('caps a legacy key (no recorded ceiling) at the default role', () => {
        expect(cappedApiKeyRole('superAdmin', null)).toBe('user')
        expect(cappedApiKeyRole('operator', null)).toBe('user')
    })

    it('leaves an account already below the cap alone', () => {
        expect(cappedApiKeyRole('user', 'viewer')).toBeNull()
        expect(cappedApiKeyRole(null, null)).toBeNull()
    })
})
