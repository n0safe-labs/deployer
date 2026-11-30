import { z } from 'zod'
// Bare `zod` (not `zod/v4`): see local-account-step for why.

/**
 * What the wizard requires before it may start an installation, in ONE place.
 *
 * Three things read this and must agree: a step's button (disabled until its
 * part is valid), the review screen (lists what is missing and blocks Start),
 * and the wizard's own guard right before it fires the install. Each used to
 * decide for itself, so a rule changed in one place was silently not changed in
 * the others.
 */

export const USERNAME_MIN = 3
export const PASSWORD_MIN = 8

export const accountSchema = z.object({
    username: z
        .string()
        .trim()
        .min(USERNAME_MIN, `Use at least ${String(USERNAME_MIN)} characters`),
    email: z.email('Enter a valid email address, like admin@example.com'),
    password: z
        .string()
        .min(PASSWORD_MIN, `Use at least ${String(PASSWORD_MIN)} characters`),
})

export interface AccountValues {
    username: string
    email: string
    password: string
}

/** What is still missing from the admin account, as short phrases. */
export function accountProblems(values: AccountValues): string[] {
    const problems: string[] = []
    if (values.username.trim().length < USERNAME_MIN) {
        problems.push(`a username (${String(USERNAME_MIN)}+ characters)`)
    }
    if (!z.email().safeParse(values.email.trim()).success) {
        problems.push('a valid email')
    }
    if (values.password.length < PASSWORD_MIN) {
        problems.push(`a password (${String(PASSWORD_MIN)}+ characters)`)
    }
    return problems
}

/** What the installation needs, taken from the wizard's state. */
export interface StartInput {
    mode: 'local' | 'remote' | null
    remoteToken: string
    local: AccountValues & { dbMode: 'managed' | 'existing'; dbUrl: string }
}

/** Everything that still blocks Start; empty means it may start. */
export function startBlockers(input: StartInput): string[] {
    if (input.mode === null) return ['a choice of how to start']
    if (input.mode === 'remote') {
        return input.remoteToken.trim().length === 0 ? ['the join token'] : []
    }
    const blockers = accountProblems(input.local)
    if (input.local.dbMode === 'existing' && input.local.dbUrl.trim() === '') {
        blockers.push('the database connection string')
    }
    return blockers
}

/** ["a", "b", "c"] -> "a, b and c" */
export function sentence(items: readonly string[]): string {
    if (items.length <= 1) return items.join('')
    return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1] ?? ''}`
}
