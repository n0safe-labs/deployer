/**
 * The auth forms' client-side checks. One place, so the sign-in door, the
 * challenge and the reset view cannot disagree about what a valid email or a
 * long-enough password is. Better Auth's own floor is 8 characters
 * (`minPasswordLength`), kept in sync here rather than re-derived per page.
 */

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export function emailProblem(value: string): string | null {
    const trimmed = value.trim()
    if (trimmed === '') return 'Enter your email address.'
    return EMAIL.test(trimmed) ? null : 'Enter a valid email address.'
}

/** Sign-in only needs a value: an existing password may predate the floor. */
export function requiredPasswordProblem(value: string): string | null {
    return value === '' ? 'Enter your password.' : null
}

export function newPasswordProblem(value: string): string | null {
    if (value === '') return 'Enter a new password.'
    return value.length >= 8 ? null : 'Use at least 8 characters.'
}

export function confirmProblem(value: string, confirm: string): string | null {
    return value === confirm ? null : 'The two passwords do not match.'
}
