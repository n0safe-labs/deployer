/**
 * Password rules and a plain-words strength guide. The platform accepts 8 to 128 characters (the
 * identity service checks nothing else), so strength is advice, never a gate.
 */

export const PASSWORD_MIN = 8
export const PASSWORD_MAX = 128

export interface PasswordStrength {
    /** 0 too short, 1 weak, 2 fair, 3 strong. */
    level: 0 | 1 | 2 | 3
    word: string
    /** What to do next; empty when nothing more is needed. */
    advice: string
}

const COMMON = new Set([
    'password',
    'password1',
    '12345678',
    '123456789',
    '1234567890',
    'qwertyui',
    'qwertyuiop',
    'iloveyou',
    'letmein1',
    'changeme',
])

function classes(value: string): number {
    return [/[a-z]/, /[A-Z]/, /[0-9]/, /[^a-zA-Z0-9]/].filter((pattern) =>
        pattern.test(value)
    ).length
}

export function passwordStrength(value: string): PasswordStrength {
    if (value.length < PASSWORD_MIN) {
        return {
            level: 0,
            word: 'Too short',
            advice: `Use at least ${String(PASSWORD_MIN)} characters.`,
        }
    }
    if (COMMON.has(value.toLowerCase()) || /^(.)\1+$/.test(value)) {
        return {
            level: 1,
            word: 'Weak',
            advice: 'This is easy to guess. Use a few unrelated words instead.',
        }
    }
    const points =
        (value.length >= 12 ? 1 : 0) +
        (value.length >= 16 ? 1 : 0) +
        (classes(value) >= 3 ? 1 : 0)
    if (points >= 2) return { level: 3, word: 'Strong', advice: '' }
    if (points === 1) {
        return {
            level: 2,
            word: 'Fair',
            advice: 'A longer password is stronger: 12 characters or more.',
        }
    }
    return {
        level: 1,
        word: 'Weak',
        advice: 'Make it longer, or mix letters, numbers and symbols.',
    }
}

const GENERATED_ALPHABET =
    'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789'

/**
 * A random 16-character password from letters and digits that cannot be mistaken for each other
 * (no 0/O, 1/l/I), for an administrator who reads it out to someone.
 */
export function generatePassword(length = 16): string {
    const limit = 256 - (256 % GENERATED_ALPHABET.length)
    let out = ''
    while (out.length < length) {
        const bytes = crypto.getRandomValues(new Uint8Array(length * 2))
        for (const byte of bytes) {
            if (byte >= limit || out.length >= length) continue
            out += GENERATED_ALPHABET[byte % GENERATED_ALPHABET.length] ?? ''
        }
    }
    return out
}
