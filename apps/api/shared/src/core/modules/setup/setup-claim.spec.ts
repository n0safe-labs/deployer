import { describe, expect, it } from 'vitest'

import {
    deriveSetupClaimToken,
    resolveSetupClaimToken,
    verifySetupClaim,
} from './setup-claim'

const AUTH_SECRET = 'a-per-install-secret-0123456789abcdef'

describe('resolveSetupClaimToken', () => {
    it('uses the installer-issued value when one is configured', () => {
        expect(resolveSetupClaimToken('installer-token', AUTH_SECRET)).toBe(
            'installer-token'
        )
    })

    it('trims the configured value so a newline cannot split the authority', () => {
        expect(resolveSetupClaimToken('  installer-token\n', AUTH_SECRET)).toBe(
            'installer-token'
        )
    })

    it('falls back to the HMAC for a bare compose install', () => {
        expect(resolveSetupClaimToken(undefined, AUTH_SECRET)).toBe(
            deriveSetupClaimToken(AUTH_SECRET)
        )
        expect(resolveSetupClaimToken('   ', AUTH_SECRET)).toBe(
            deriveSetupClaimToken(AUTH_SECRET)
        )
    })

    it('leaves claims disabled when neither value exists', () => {
        expect(resolveSetupClaimToken(undefined, undefined)).toBeNull()
        expect(resolveSetupClaimToken('', '')).toBeNull()
    })

    it('accepts exactly the resolved authority and refuses the other one', () => {
        const configured = resolveSetupClaimToken(
            'installer-token',
            AUTH_SECRET
        )
        expect(verifySetupClaim('installer-token', configured)).toBe('ok')
        expect(
            verifySetupClaim(deriveSetupClaimToken(AUTH_SECRET), configured)
        ).toBe('refused')
    })
})
