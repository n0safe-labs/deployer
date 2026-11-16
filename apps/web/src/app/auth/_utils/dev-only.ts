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

/** Turn a raw auth failure into a sentence an operator can act on. */
export function signInErrorHint(message: string): string | null {
    const m = message.toLowerCase()
    if (/invalid|incorrect|credentials|password/.test(m)) {
        return 'Check the email and password, then try again. Passwords are case-sensitive.'
    }
    if (/too many|rate|limit/.test(m)) {
        return 'Too many attempts. Wait a minute before trying again.'
    }
    if (/network|fetch|unreachable|failed to/.test(m)) {
        return 'The platform API may be down or still starting. Try again in a moment.'
    }
    return null
}
