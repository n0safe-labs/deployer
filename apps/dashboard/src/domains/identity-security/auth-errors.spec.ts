import { describe, expect, it } from 'vitest'

import { en } from '@/i18n/messages/en'

import {
    assertAuthStatus,
    AUTH_FAILURES,
    AuthRefusal,
    authFailureCode,
    authFailureCopy,
    authFailureFromRedirect,
    isAuthRefusal,
    unwrapAuth,
    type AuthFailureCode,
} from './auth-errors'

describe('AUTH_FAILURES', () => {
    it.each(Object.keys(AUTH_FAILURES))(
        '%s has three distinct keys that exist in en',
        (code) => {
            const copy = AUTH_FAILURES[code as AuthFailureCode]
            const keys = [copy.titleKey, copy.explanationKey, copy.nextStepKey]
            expect(new Set(keys).size).toBe(3)
            for (const key of keys) {
                expect(key).not.toBe('')
                expect(en[key]).toBeTruthy()
            }
            expect(copy.code).toBe(code)
        }
    )

    it('returns the copy for a code, an error, and null', () => {
        expect(authFailureCopy('banned')).toBe(AUTH_FAILURES.banned)
        expect(authFailureCopy({ status: 401 })).toBe(
            AUTH_FAILURES['invalid-credentials']
        )
        expect(authFailureCopy(null)).toBe(
            AUTH_FAILURES['provider-unavailable']
        )
        expect(authFailureCopy(undefined)).toBe(
            AUTH_FAILURES['provider-unavailable']
        )
    })
})

describe('authFailureCode', () => {
    it.each([
        ['BANNED_USER', 'banned'],
        ['EMAIL_NOT_VERIFIED', 'unverified'],
        ['INVALID_EMAIL_OR_PASSWORD', 'invalid-credentials'],
        ['INVALID_PASSWORD', 'invalid-credentials'],
        ['INVALID_EMAIL', 'invalid-credentials'],
        ['USER_NOT_FOUND', 'invalid-credentials'],
        ['SESSION_EXPIRED', 'session-expired'],
        ['SESSION_NOT_FRESH', 'session-expired'],
        ['SESSION_REQUIRED', 'session-expired'],
        ['TOO_MANY_REQUESTS', 'rate-limited'],
        ['ACCOUNT_TEMPORARILY_LOCKED', 'rate-limited'],
        ['INVALID_CODE', 'invalid-code'],
        ['OTP_HAS_EXPIRED', 'invalid-code'],
        ['TOTP_NOT_ENABLED', 'invalid-code'],
        ['TOTP_NOT_CONFIGURED', 'invalid-code'],
        ['OTP_NOT_ENABLED', 'invalid-code'],
        ['INVALID_BACKUP_CODE', 'invalid-backup-code'],
        ['BACKUP_CODES_NOT_ENABLED', 'invalid-backup-code'],
        ['PASSWORD_TOO_SHORT', 'password-policy'],
        ['PASSWORD_TOO_LONG', 'password-policy'],
        ['INVALID_ORIGIN', 'origin-refused'],
        ['MISSING_OR_NULL_ORIGIN', 'origin-refused'],
        ['INVALID_CALLBACK_URL', 'origin-refused'],
        ['INVALID_REDIRECT_URL', 'origin-refused'],
        ['CROSS_SITE_NAVIGATION_LOGIN_BLOCKED', 'origin-refused'],
        ['PASSKEY_NOT_FOUND', 'passkey-rejected'],
        ['AUTHENTICATION_FAILED', 'passkey-rejected'],
        ['FAILED_TO_VERIFY_REGISTRATION', 'passkey-rejected'],
        ['CHALLENGE_NOT_FOUND', 'passkey-rejected'],
        ['PROVIDER_NOT_FOUND', 'provider-unavailable'],
    ] as const)('maps %s to %s', (providerCode, expected) => {
        expect(authFailureCode({ code: providerCode })).toBe(expected)
    })

    it('checks the code before the status', () => {
        expect(authFailureCode({ code: 'BANNED_USER', status: 401 })).toBe(
            'banned'
        )
    })

    it('maps statuses when no code matches', () => {
        expect(authFailureCode({ status: 429 })).toBe('rate-limited')
        expect(authFailureCode({ status: 500 })).toBe('provider-unavailable')
        expect(authFailureCode({ status: 503 })).toBe('provider-unavailable')
        expect(authFailureCode({ status: 0 })).toBe('provider-unavailable')
        expect(authFailureCode({ status: 401 })).toBe('invalid-credentials')
        expect(authFailureCode({ status: 403 })).toBe('unknown')
        expect(authFailureCode({})).toBe('unknown')
    })

    it('treats an absent error as provider-unavailable', () => {
        expect(authFailureCode(undefined)).toBe('provider-unavailable')
        expect(authFailureCode(null)).toBe('provider-unavailable')
    })

    it('never inspects the provider message', () => {
        expect(
            authFailureCode({
                status: 400,
                message: 'BANNED_USER Invalid email or password',
            })
        ).toBe('unknown')
    })
})

describe('authFailureFromRedirect', () => {
    it.each([
        ['access_denied', 'sso-cancelled'],
        ['ACCESS_DENIED', 'sso-cancelled'],
        ['email_not_verified', 'unverified'],
        ['banned', 'banned'],
        ['something-else', 'provider-unavailable'],
    ] as const)('maps %s to %s', (raw, expected) => {
        expect(authFailureFromRedirect(raw)).toBe(expected)
    })

    it('returns null for absent or empty values', () => {
        expect(authFailureFromRedirect(null)).toBeNull()
        expect(authFailureFromRedirect(undefined)).toBeNull()
        expect(authFailureFromRedirect('')).toBeNull()
        expect(authFailureFromRedirect([])).toBeNull()
    })

    it('reads the first array value', () => {
        expect(authFailureFromRedirect(['banned', 'access_denied'])).toBe(
            'banned'
        )
    })
})

describe('AuthRefusal', () => {
    it('carries failure, status and providerCode without the provider message', () => {
        const refusal = new AuthRefusal('sign-in', {
            status: 401,
            code: 'INVALID_EMAIL_OR_PASSWORD',
            message: 'Invalid email or password',
        })
        expect(refusal).toBeInstanceOf(AuthRefusal)
        expect(refusal).toBeInstanceOf(Error)
        expect(isAuthRefusal(refusal)).toBe(true)
        expect(refusal.operation).toBe('sign-in')
        expect(refusal.failure).toBe('invalid-credentials')
        expect(refusal.status).toBe(401)
        expect(refusal.providerCode).toBe('INVALID_EMAIL_OR_PASSWORD')
        expect(refusal.message).not.toContain('Invalid email or password')
        expect(refusal.message).toBe('sign-in refused (invalid-credentials)')
    })

    it('is false for other values', () => {
        expect(isAuthRefusal(new Error('x'))).toBe(false)
        expect(isAuthRefusal(null)).toBe(false)
        expect(isAuthRefusal('sign-in refused')).toBe(false)
    })
})

describe('unwrapAuth', () => {
    it('returns data when there is no error', () => {
        expect(unwrapAuth({ data: 42 }, 'load')).toBe(42)
    })

    it('throws an AuthRefusal on error or a missing result', () => {
        expect(() =>
            unwrapAuth(
                {
                    error: {
                        status: 429,
                        code: 'TOO_MANY_REQUESTS',
                        message: 'slow down',
                    },
                },
                'load'
            )
        ).toThrow(AuthRefusal)
        expect(() => unwrapAuth(null, 'load')).toThrow(AuthRefusal)
        expect(() => unwrapAuth(undefined, 'load')).toThrow(AuthRefusal)
    })
})

describe('assertAuthStatus', () => {
    it('throws on status false with REVOKE_REFUSED and 409', () => {
        try {
            assertAuthStatus({ status: false }, 'revoke-session')
            expect.unreachable()
        } catch (caught) {
            expect(caught).toBeInstanceOf(AuthRefusal)
            const refusal = caught as AuthRefusal
            expect(refusal.providerCode).toBe('REVOKE_REFUSED')
            expect(refusal.status).toBe(409)
        }
    })

    it('accepts status true, an empty object, and undefined', () => {
        expect(() => {
            assertAuthStatus({ status: true }, 'x')
        }).not.toThrow()
        expect(() => {
            assertAuthStatus({}, 'x')
        }).not.toThrow()
        expect(() => {
            assertAuthStatus(undefined, 'x')
        }).not.toThrow()
        expect(() => {
            assertAuthStatus(null, 'x')
        }).not.toThrow()
    })
})
