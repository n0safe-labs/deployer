import { describe, expect, it } from 'vitest'

import { authErrorCopy, authSupportLine } from './copy'
import { demoCredentialsEnabled } from './dev-only'
import { stripSearchParam } from './link-token'
import { safeRedirectTarget } from './redirect'
import { confirmProblem, emailProblem, newPasswordProblem } from './validate'

describe('demoCredentialsEnabled', () => {
    it('needs an explicit opt-in, not just a dev build', () => {
        expect(demoCredentialsEnabled(undefined)).toBe(false)
        expect(demoCredentialsEnabled('')).toBe(false)
        expect(demoCredentialsEnabled('0')).toBe(false)
        expect(demoCredentialsEnabled('1')).toBe(true)
        expect(demoCredentialsEnabled('true')).toBe(true)
    })
})

describe('authErrorCopy', () => {
    it('keys on the code, checks rate limiting before credentials', () => {
        expect(authErrorCopy('TOO_MANY_REQUESTS').title).toMatch(/Too many/)
        expect(authErrorCopy('RATE_LIMITED').title).toMatch(/Too many/)
        expect(authErrorCopy('TOO_MANY_REQUESTS').action).toMatch(/Wait/)
        expect(authErrorCopy('INVALID_EMAIL_OR_PASSWORD').action).toMatch(
            /case-sensitive/
        )
        expect(authErrorCopy('INVALID_TWO_FACTOR_COOKIE').action).toMatch(
            /Sign in again/
        )
    })

    it('renders generic copy for an unknown or absent code', () => {
        expect(authErrorCopy(undefined).title).toBe('Sign-in was refused')
        expect(authErrorCopy('SOMETHING_ELSE').action).toMatch(/support line/)
    })

    it('builds a quotable support line', () => {
        const line = authSupportLine('NETWORK', new Date('2026-01-02T03:04:05Z'))
        expect(line).toContain('NETWORK')
        expect(line).toContain('2026-01-02T03:04:05.000Z')
    })
})

describe('stripSearchParam', () => {
    it('returns the token and the remaining query, dropping the token', () => {
        expect(stripSearchParam('?token=abc&returnTo=%2Fx', 'token')).toEqual({
            value: 'abc',
            rest: '?returnTo=%2Fx',
        })
        expect(stripSearchParam('?token=abc', 'token')).toEqual({
            value: 'abc',
            rest: '',
        })
        expect(stripSearchParam('', 'token')).toEqual({
            value: null,
            rest: '',
        })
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

describe('auth form validation', () => {
    it('rejects an empty or malformed email', () => {
        expect(emailProblem('')).toMatch(/Enter your email/)
        expect(emailProblem('nope')).toMatch(/valid email/)
        expect(emailProblem('admin@example.com')).toBeNull()
    })

    it('keeps the eight-character floor for a new password', () => {
        expect(newPasswordProblem('short')).toMatch(/at least 8/)
        expect(newPasswordProblem('longenough')).toBeNull()
    })

    it('requires the confirm field to match', () => {
        expect(confirmProblem('longenough', 'typo')).toMatch(/do not match/)
        expect(confirmProblem('longenough', 'longenough')).toBeNull()
    })
})
