import { App } from '@/routes'

import type { Route } from 'next'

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
): Route {
    const value = Array.isArray(raw) ? raw[0] : raw
    if (typeof value !== 'string' || value === '') return App()
    if (!value.startsWith('/')) return App()
    const lower = value.toLowerCase()
    if (
        value.startsWith('//') ||
        value.startsWith('/\\') ||
        lower.startsWith('/%5c')
    ) {
        return App()
    }
    try {
        const resolved = new URL(value, 'http://deployer.invalid')
        if (resolved.origin !== 'http://deployer.invalid') return App()
        // User-supplied ?next, validated same-origin/in-app above: this boundary earns the cast.
        return value as Route
    } catch {
        return App()
    }
}
