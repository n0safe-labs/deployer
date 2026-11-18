/**
 * One auth failure copy table (AUTH §4, defect D5).
 *
 * Keyed on Better Auth's stable `error.code`, never on its English message, and
 * never on the HTTP status alone. `title` names the refusal, `consequence` says
 * what it means, `action` is the one next step. Unknown codes render generic
 * copy plus the code, so the operator still has something to quote to support.
 */

export interface AuthErrorCopy {
    title: string
    consequence: string
    action: string
}

const TOO_MANY_ATTEMPTS: AuthErrorCopy = {
    title: 'Too many attempts',
    consequence: 'Sign-in from this address is temporarily blocked.',
    action: 'Wait a minute, then try again.',
}

const TWO_FACTOR_CODE: AuthErrorCopy = {
    title: 'That code was not accepted',
    consequence: 'Authenticator codes expire every 30 seconds.',
    action: 'Enter the current 6-digit code, or paste one of the backup codes you saved.',
}

const COPY: Readonly<Record<string, AuthErrorCopy>> = {
    TOO_MANY_REQUESTS: TOO_MANY_ATTEMPTS,
    RATE_LIMITED: TOO_MANY_ATTEMPTS,
    BANNED_USER: {
        title: 'This account is locked',
        consequence: 'An administrator disabled sign-in for it.',
        action: 'An administrator can issue a temporary password.',
    },
    EMAIL_NOT_VERIFIED: {
        title: 'Address not verified',
        consequence: 'The account exists but this address was never confirmed.',
        action: 'Use the verification link this server sent, or ask an administrator to confirm the address.',
    },
    INVALID_EMAIL_OR_PASSWORD: {
        title: 'Email or password is wrong',
        consequence: 'No account matches that pair.',
        action: 'Check both and try again. Passwords are case-sensitive.',
    },
    INVALID_CODE: TWO_FACTOR_CODE,
    INVALID_OTP: TWO_FACTOR_CODE,
    OTP_HAS_EXPIRED: TWO_FACTOR_CODE,
    INVALID_TWO_FACTOR_COOKIE: {
        title: 'This challenge expired',
        consequence: 'The short-lived second-factor step is gone.',
        action: 'Sign in again to start a new challenge.',
    },
    INVALID_TOKEN: {
        title: 'This link is not valid',
        consequence: 'Links are single-use and expire on their own.',
        action: 'Request a new one below.',
    },
    TOKEN_EXPIRED: {
        title: 'This link has expired',
        consequence: 'Links are single-use and expire on their own.',
        action: 'Request a new one below.',
    },
    RESET_PASSWORD_DISABLED: {
        title: 'Self-service reset is off',
        consequence: 'This deployment has no mail transport, so no reset link can be sent.',
        action: 'An administrator can issue a temporary password.',
    },
    PASSWORD_TOO_SHORT: {
        title: 'Password too short',
        consequence: 'This server requires at least 8 characters.',
        action: 'Choose a longer password.',
    },
    NETWORK: {
        title: 'The server did not answer',
        consequence: 'The platform API may be down or still starting.',
        action: 'Check that it is running, then try again.',
    },
}

const GENERIC: AuthErrorCopy = {
    title: 'Sign-in was refused',
    consequence: 'The request did not succeed.',
    action: 'Try again. If it keeps happening, copy the support line below.',
}

export function authErrorCopy(code: string | null | undefined): AuthErrorCopy {
    if (code === null || code === undefined) return GENERIC
    return COPY[code] ?? GENERIC
}

/**
 * Narrow Better Auth's error union down to its stable `code`. The unions mix
 * shapes (and a plain string in places), so the property is read reflectively
 * instead of cast.
 */
export function readErrorCode(error: unknown, fallback = 'UNKNOWN'): string {
    if (typeof error === 'object' && error !== null && 'code' in error) {
        const code = Reflect.get(error, 'code')
        if (typeof code === 'string' && code !== '') return code
    }
    return fallback
}

/** `host · route · code · timestamp` — the line a support thread starts with. */
export function authSupportLine(code: string, now: Date = new Date()): string {
    if (typeof window === 'undefined') {
        return `— · — · ${code} · ${now.toISOString()}`
    }
    return [
        window.location.host,
        window.location.pathname,
        code,
        now.toISOString(),
    ].join(' · ')
}
