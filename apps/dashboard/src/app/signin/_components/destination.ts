/**
 * Where a sign-in may land: an in-app path, never another origin.
 *
 * History: `/\\evil.com` and `/%5Cevil.com` are protocol-relative after some
 * browser normalisation, so checking only `//` was not enough. Resolve against a
 * fixed origin as a second check; anything that leaves this origin falls back to
 * the board.
 */
export function safeDestination(
    raw: string | string[] | undefined | null
): string {
    const value = Array.isArray(raw) ? raw[0] : raw
    if (typeof value !== 'string' || value === '') return '/'
    if (!value.startsWith('/')) return '/'
    const lower = value.toLowerCase()
    if (
        value.startsWith('//') ||
        value.startsWith('/\\') ||
        lower.startsWith('/%5c')
    ) {
        return '/'
    }
    try {
        const resolved = new URL(value, 'http://deployer.invalid')
        if (resolved.origin !== 'http://deployer.invalid') return '/'
        return value
    } catch {
        return '/'
    }
}
