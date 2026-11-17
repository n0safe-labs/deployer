/** Where a successful sign-in goes when the URL does not name a safe target. */
export const DEFAULT_SIGN_IN_TARGET = '/dashboard'

/**
 * Accept only a same-origin absolute path.
 *
 * `redirectTo` arrives from the URL, so it is attacker-controlled: without this
 * an operator can be sent to `//evil.example` (protocol-relative) or
 * `https://evil.example` after a successful sign-in. Resolving against a
 * throwaway origin rejects both while also normalising `/\evil` and embedded
 * credentials.
 */
export function safeRedirectTarget(
    target: string | null | undefined,
    fallback: string = DEFAULT_SIGN_IN_TARGET
): string {
    if (!target?.startsWith('/')) return fallback
    try {
        const resolved = new URL(target, 'http://local.invalid')
        if (resolved.origin !== 'http://local.invalid') return fallback
        return `${resolved.pathname}${resolved.search}${resolved.hash}`
    } catch {
        return fallback
    }
}
