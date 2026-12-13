import type { MessageKey } from '@/i18n/messages/en'

export const AUTH_RATE_LIMIT_WINDOW_SECONDS = 60

export type AuthFailureCode =
    | 'rate-limited'
    | 'banned'
    | 'unverified'
    | 'two-factor-required'
    | 'invalid-credentials'
    | 'session-expired'
    | 'provider-unavailable'
    | 'passkey-rejected'
    | 'passkey-unsupported'
    | 'invalid-code'
    | 'invalid-backup-code'
    | 'origin-refused'
    | 'sso-cancelled'
    | 'password-policy'
    | 'unknown'

export interface AuthFailureCopy {
    readonly code: AuthFailureCode
    readonly titleKey: MessageKey
    readonly explanationKey: MessageKey
    readonly nextStepKey: MessageKey
}

export interface AuthErrorLike {
    readonly status?: number | null
    readonly statusText?: string | null
    readonly code?: string | null
    readonly message?: string | null
}

export const AUTH_FAILURES: Readonly<Record<AuthFailureCode, AuthFailureCopy>> =
    {
        'rate-limited': {
            code: 'rate-limited',
            titleKey: 'signin.failure.rate-limited.title',
            explanationKey: 'signin.failure.rate-limited.explanation',
            nextStepKey: 'signin.failure.rate-limited.next',
        },
        banned: {
            code: 'banned',
            titleKey: 'signin.failure.banned.title',
            explanationKey: 'signin.failure.banned.explanation',
            nextStepKey: 'signin.failure.banned.next',
        },
        unverified: {
            code: 'unverified',
            titleKey: 'signin.failure.unverified.title',
            explanationKey: 'signin.failure.unverified.explanation',
            nextStepKey: 'signin.failure.unverified.next',
        },
        'two-factor-required': {
            code: 'two-factor-required',
            titleKey: 'signin.failure.two-factor-required.title',
            explanationKey: 'signin.failure.two-factor-required.explanation',
            nextStepKey: 'signin.failure.two-factor-required.next',
        },
        'invalid-credentials': {
            code: 'invalid-credentials',
            titleKey: 'signin.failure.invalid-credentials.title',
            explanationKey: 'signin.failure.invalid-credentials.explanation',
            nextStepKey: 'signin.failure.invalid-credentials.next',
        },
        'session-expired': {
            code: 'session-expired',
            titleKey: 'signin.failure.session-expired.title',
            explanationKey: 'signin.failure.session-expired.explanation',
            nextStepKey: 'signin.failure.session-expired.next',
        },
        'provider-unavailable': {
            code: 'provider-unavailable',
            titleKey: 'signin.failure.provider-unavailable.title',
            explanationKey: 'signin.failure.provider-unavailable.explanation',
            nextStepKey: 'signin.failure.provider-unavailable.next',
        },
        'passkey-rejected': {
            code: 'passkey-rejected',
            titleKey: 'signin.failure.passkey-rejected.title',
            explanationKey: 'signin.failure.passkey-rejected.explanation',
            nextStepKey: 'signin.failure.passkey-rejected.next',
        },
        'passkey-unsupported': {
            code: 'passkey-unsupported',
            titleKey: 'signin.failure.passkey-unsupported.title',
            explanationKey: 'signin.failure.passkey-unsupported.explanation',
            nextStepKey: 'signin.failure.passkey-unsupported.next',
        },
        'invalid-code': {
            code: 'invalid-code',
            titleKey: 'signin.failure.invalid-code.title',
            explanationKey: 'signin.failure.invalid-code.explanation',
            nextStepKey: 'signin.failure.invalid-code.next',
        },
        'invalid-backup-code': {
            code: 'invalid-backup-code',
            titleKey: 'signin.failure.invalid-backup-code.title',
            explanationKey: 'signin.failure.invalid-backup-code.explanation',
            nextStepKey: 'signin.failure.invalid-backup-code.next',
        },
        'origin-refused': {
            code: 'origin-refused',
            titleKey: 'signin.failure.origin-refused.title',
            explanationKey: 'signin.failure.origin-refused.explanation',
            nextStepKey: 'signin.failure.origin-refused.next',
        },
        'sso-cancelled': {
            code: 'sso-cancelled',
            titleKey: 'signin.failure.sso-cancelled.title',
            explanationKey: 'signin.failure.sso-cancelled.explanation',
            nextStepKey: 'signin.failure.sso-cancelled.next',
        },
        'password-policy': {
            code: 'password-policy',
            titleKey: 'signin.failure.password-policy.title',
            explanationKey: 'signin.failure.password-policy.explanation',
            nextStepKey: 'signin.failure.password-policy.next',
        },
        unknown: {
            code: 'unknown',
            titleKey: 'signin.failure.unknown.title',
            explanationKey: 'signin.failure.unknown.explanation',
            nextStepKey: 'signin.failure.unknown.next',
        },
    }

const BY_PROVIDER_CODE: Readonly<Record<string, AuthFailureCode>> = {
    BANNED_USER: 'banned',
    EMAIL_NOT_VERIFIED: 'unverified',
    INVALID_EMAIL_OR_PASSWORD: 'invalid-credentials',
    INVALID_PASSWORD: 'invalid-credentials',
    INVALID_EMAIL: 'invalid-credentials',
    USER_NOT_FOUND: 'invalid-credentials',
    SESSION_EXPIRED: 'session-expired',
    SESSION_NOT_FRESH: 'session-expired',
    SESSION_REQUIRED: 'session-expired',
    TOO_MANY_REQUESTS: 'rate-limited',
    ACCOUNT_TEMPORARILY_LOCKED: 'rate-limited',
    INVALID_CODE: 'invalid-code',
    OTP_HAS_EXPIRED: 'invalid-code',
    TOTP_NOT_ENABLED: 'invalid-code',
    TOTP_NOT_CONFIGURED: 'invalid-code',
    OTP_NOT_ENABLED: 'invalid-code',
    INVALID_BACKUP_CODE: 'invalid-backup-code',
    BACKUP_CODES_NOT_ENABLED: 'invalid-backup-code',
    PASSWORD_TOO_SHORT: 'password-policy',
    PASSWORD_TOO_LONG: 'password-policy',
    INVALID_ORIGIN: 'origin-refused',
    MISSING_OR_NULL_ORIGIN: 'origin-refused',
    INVALID_CALLBACK_URL: 'origin-refused',
    INVALID_REDIRECT_URL: 'origin-refused',
    CROSS_SITE_NAVIGATION_LOGIN_BLOCKED: 'origin-refused',
    PASSKEY_NOT_FOUND: 'passkey-rejected',
    AUTHENTICATION_FAILED: 'passkey-rejected',
    FAILED_TO_VERIFY_REGISTRATION: 'passkey-rejected',
    CHALLENGE_NOT_FOUND: 'passkey-rejected',
    PROVIDER_NOT_FOUND: 'provider-unavailable',
}

export function authFailureCode(
    error: AuthErrorLike | null | undefined
): AuthFailureCode {
    if (!error) return 'provider-unavailable'
    if (error.code) {
        const byCode = BY_PROVIDER_CODE[error.code.toUpperCase()]
        if (byCode) return byCode
    }
    const status = error.status
    if (status === 429) return 'rate-limited'
    if (
        status === 0 ||
        (status !== null && status !== undefined && status >= 500)
    )
        return 'provider-unavailable'
    if (status === 401) return 'invalid-credentials'
    return 'unknown'
}

export function authFailureCopy(
    input: AuthErrorLike | AuthFailureCode | null | undefined
): AuthFailureCopy {
    if (typeof input === 'string') {
        return AUTH_FAILURES[input] ?? AUTH_FAILURES.unknown
    }
    return AUTH_FAILURES[authFailureCode(input)]
}

export function authFailureFromRedirect(
    raw: string | string[] | null | undefined
): AuthFailureCode | null {
    const value = (Array.isArray(raw) ? raw[0] : raw)?.toLowerCase()
    if (!value) return null
    if (value === 'access_denied') return 'sso-cancelled'
    if (value === 'email_not_verified') return 'unverified'
    if (value === 'banned') return 'banned'
    return 'provider-unavailable'
}

export class AuthRefusal extends Error {
    readonly operation: string
    readonly failure: AuthFailureCode
    readonly status: number | null
    readonly providerCode: string | null

    constructor(operation: string, error?: AuthErrorLike | null) {
        const failure = authFailureCode(error ?? null)
        super(`${operation} refused (${failure})`)
        Object.setPrototypeOf(this, new.target.prototype)
        this.name = 'AuthRefusal'
        this.operation = operation
        this.failure = failure
        this.status = error?.status ?? null
        this.providerCode = error?.code ?? null
    }
}

export function isAuthRefusal(value: unknown): value is AuthRefusal {
    return value instanceof AuthRefusal
}

export function unwrapAuth<T>(
    result: { data?: T; error?: AuthErrorLike | null } | null | undefined,
    operation: string
): T {
    if (!result || result.error) {
        throw new AuthRefusal(operation, result?.error ?? null)
    }
    return result.data as T
}

/** Better Auth's revoke endpoints answer `{ status: boolean }`; `false` is a refusal. */
export function assertAuthStatus(
    data: { status?: boolean } | null | undefined,
    operation: string
): void {
    if (data?.status === false) {
        throw new AuthRefusal(operation, {
            status: 409,
            code: 'REVOKE_REFUSED',
        })
    }
}
