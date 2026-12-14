import { timingSafeEqual } from 'node:crypto'

/**
 * Compares two secrets without leaking which byte differed.
 *
 * `===` on a secret is a timing oracle: V8 compares string internals and stops at the first difference, so an attacker
 * can recover a prefix byte by byte. Padding both byte strings to equal length and comparing with `timingSafeEqual`
 * keeps the byte loop constant-time; the length equality check is folded into the result without early exit.
 *
 * An empty or absent expected value is never a match: a missing configuration must not authenticate anyone, which is
 * also what makes `secretsMatch(undefined, undefined)` safe by construction.
 */
export function secretsMatch(
    presented: string | null | undefined,
    expected: string | null | undefined
): boolean {
    if (expected === undefined || expected === null || expected.length === 0)
        return false
    if (presented === undefined || presented === null) return false

    const presentedBytes = Buffer.from(presented, 'utf8')
    const expectedBytes = Buffer.from(expected, 'utf8')
    const length = Math.max(presentedBytes.length, expectedBytes.length, 1)
    const paddedPresented = Buffer.alloc(length)
    const paddedExpected = Buffer.alloc(length)
    presentedBytes.copy(paddedPresented)
    expectedBytes.copy(paddedExpected)
    return (
        timingSafeEqual(paddedPresented, paddedExpected) &&
        presentedBytes.length === expectedBytes.length
    )
}

/** `Authorization: Bearer <token>` → `<token>`; anything else (including no header) → `null`. */
export function bearerToken(header: string | null | undefined): string | null {
    if (header === undefined || header === null) return null
    const [scheme, ...rest] = header.trim().split(/\s+/u)
    if (scheme?.toLowerCase() !== 'bearer') return null
    const token = rest.join(' ')
    return token.length === 0 ? null : token
}
