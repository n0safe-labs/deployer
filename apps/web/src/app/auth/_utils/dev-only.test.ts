import { describe, expect, it } from 'vitest'

import {
    devConveniencesEnabled,
    demoCredentialsEnabled,
    signInErrorHint,
} from './dev-only'
import { safeRedirectTarget } from './redirect'

describe('devConveniencesEnabled', () => {
    it('is off in production and on elsewhere', () => {
        expect(devConveniencesEnabled('production')).toBe(false)
        expect(devConveniencesEnabled('development')).toBe(true)
        expect(devConveniencesEnabled('test')).toBe(true)
    })
})

describe('demoCredentialsEnabled', () => {
    it('needs an explicit opt-in, not just a dev build', () => {
        expect(demoCredentialsEnabled(undefined)).toBe(false)
        expect(demoCredentialsEnabled('')).toBe(false)
        expect(demoCredentialsEnabled('0')).toBe(false)
        expect(demoCredentialsEnabled('1')).toBe(true)
        expect(demoCredentialsEnabled('true')).toBe(true)
    })
})

describe('signInErrorHint', () => {
    it('maps auth failures by code, not by the English message', () => {
        expect(signInErrorHint({ code: 'INVALID_EMAIL_OR_PASSWORD' })).toMatch(
            /case-sensitive/
        )
        expect(signInErrorHint({ code: 'BANNED_USER' })).toMatch(/banned/)
        expect(signInErrorHint({ code: 'EMAIL_NOT_VERIFIED' })).toMatch(
            /Verify your email/
        )
        expect(signInErrorHint({ code: 'INVALID_CODE' })).toMatch(
            /code was not accepted/
        )
        expect(signInErrorHint({ code: 'NETWORK' })).toMatch(/API/)
        expect(signInErrorHint({})).toBeNull()
    })

    it('checks rate limiting before credentials', () => {
        expect(
            signInErrorHint({ code: 'TOO_MANY_REQUESTS', status: 401 })
        ).toMatch(/Wait/)
        expect(signInErrorHint({ status: 429 })).toMatch(/Wait/)
    })

    it('returns no hint for an unknown code', () => {
        expect(signInErrorHint({ code: 'SOMETHING_ELSE' })).toBeNull()
    })
})

describe('safeRedirectTarget', () => {
    it('accepts a same-origin path and defaults to the dashboard', () => {
        expect(safeRedirectTarget('/dashboard/services?tab=1')).toBe(
            '/dashboard/services?tab=1'
        )
        expect(safeRedirectTarget(undefined)).toBe('/dashboard')
        expect(safeRedirectTarget('')).toBe('/dashboard')
    })

    it('rejects absolute, protocol-relative and backslash targets', () => {
        expect(safeRedirectTarget('https://evil.example')).toBe('/dashboard')
        expect(safeRedirectTarget('//evil.example')).toBe('/dashboard')
        expect(safeRedirectTarget('/\\evil.example')).toBe('/dashboard')
        expect(safeRedirectTarget('dashboard')).toBe('/dashboard')
    })
})
