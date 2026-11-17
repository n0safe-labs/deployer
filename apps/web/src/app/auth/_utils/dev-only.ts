/**
 * Development-only conveniences: demo credentials, the sign-up link, devtools.
 *
 * There is no server-side "sign-up enabled" flag in the API or the contracts
 * (Better Auth is configured without one), so the gate is the build mode.
 * `NODE_ENV` is inlined by Next at build time, so this is a compile-time
 * constant in production bundles and the gated markup is dead-code eliminated.
 */
export function devConveniencesEnabled(
    nodeEnv: string | undefined = process.env.NODE_ENV
): boolean {
    return nodeEnv !== 'production'
}

/**
 * Seeded demo credentials require an explicit opt-in.
 *
 * `NODE_ENV` is not enough: a staging build run with `NODE_ENV=development`
 * would advertise the default admin password. The flag has to be set on
 * purpose, and the seeded account only exists in development anyway.
 */
export function demoCredentialsEnabled(
    flag: string | undefined = process.env.NEXT_PUBLIC_SHOW_DEV_CREDENTIALS
): boolean {
    return flag === '1' || flag === 'true'
}

/** The parts of a Better Auth failure the hint needs; `code` is stable, `message` is not. */
export interface SignInFailure {
    code?: string
    status?: number
}

const HINTS = {
    rateLimit: 'Too many attempts. Wait a minute before trying again.',
    banned: 'This account has been banned. Ask an administrator of this server.',
    unverified:
        'Verify your email address first. Use the link this server sent you.',
    twoFactor:
        'That code was not accepted. Check the authenticator code and try again, or use a backup code.',
    credentials:
        'Check the email and password, then try again. Passwords are case-sensitive.',
    network:
        'The platform API may be down or still starting. Try again in a moment.',
} as const

/**
 * Turn an auth failure into a sentence an operator can act on.
 *
 * Keyed on `error.code` (Better Auth's stable code), never on the English
 * message. Order matters: a rate-limited response can also carry a credentials
 * message, so it is checked first.
 */
export function signInErrorHint(error: SignInFailure): string | null {
    const code = error.code
    if (code === 'TOO_MANY_REQUESTS' || error.status === 429) {
        return HINTS.rateLimit
    }
    if (code === 'BANNED_USER') return HINTS.banned
    if (code === 'EMAIL_NOT_VERIFIED') return HINTS.unverified
    if (
        code === 'INVALID_CODE' ||
        code === 'INVALID_OTP' ||
        code === 'OTP_HAS_EXPIRED' ||
        code === 'INVALID_TWO_FACTOR_COOKIE'
    ) {
        return HINTS.twoFactor
    }
    if (code === 'INVALID_EMAIL_OR_PASSWORD') return HINTS.credentials
    if (code === 'NETWORK') return HINTS.network
    return null
}
