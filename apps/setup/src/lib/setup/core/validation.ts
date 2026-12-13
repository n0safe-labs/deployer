import { z } from 'zod'
// Bare `zod` (not `zod/v4`): the subpath resolved to a different instance per
// consumer in this monorepo, which made `z.object` undefined at runtime once.

/**
 * What the wizard requires, in one place. The step buttons, the review screen and
 * the guard in front of the trigger all read these rules, so they cannot disagree.
 */

export const USERNAME_MIN = 3
export const PASSWORD_MIN = 8
export const TOKEN_MIN = 20

export interface AccountValues {
    username: string
    email: string
    password: string
}

const emailSchema = z.email()

/** Field-level messages, shown next to the field once it has been visited. */
export function accountFieldErrors(values: AccountValues): {
    username?: string
    email?: string
    password?: string
} {
    const errors: { username?: string; email?: string; password?: string } = {}
    if (values.username.trim().length < USERNAME_MIN) {
        errors.username = `Use at least ${String(USERNAME_MIN)} characters`
    }
    if (!emailSchema.safeParse(values.email.trim()).success) {
        errors.email = 'Enter a valid email address, like admin@example.com'
    }
    if (values.password.length < PASSWORD_MIN) {
        errors.password = `Use at least ${String(PASSWORD_MIN)} characters`
    }
    return errors
}

/** What is still missing from the admin account, as short phrases. */
export function accountProblems(values: AccountValues): string[] {
    const errors = accountFieldErrors(values)
    const problems: string[] = []
    if (errors.username) {
        problems.push(`a username (${String(USERNAME_MIN)}+ characters)`)
    }
    if (errors.email) problems.push('a valid email')
    if (errors.password) {
        problems.push(`a password (${String(PASSWORD_MIN)}+ characters)`)
    }
    return problems
}

/** A pasted join token can only be checked for the usual copy mistakes. */
export function tokenProblem(raw: string): string | undefined {
    const value = raw.trim()
    if (value.length === 0) return undefined
    if (/\s/.test(value)) {
        return 'The token has a space or a line break in the middle. Copy it again as one piece.'
    }
    if (value.length < TOKEN_MIN) {
        return 'This looks too short to be a join token. Check that you copied all of it.'
    }
    return undefined
}

export function isPostgresUrl(value: string): boolean {
    return /^postgres(?:ql)?:\/\//i.test(value.trim())
}

/** ["a", "b", "c"] -> "a, b and c" */
export function sentence(items: readonly string[]): string {
    if (items.length <= 1) return items.join('')
    return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1] ?? ''}`
}
