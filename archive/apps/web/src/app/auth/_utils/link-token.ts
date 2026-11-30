'use client'

import * as React from 'react'

/**
 * A token link is read ONCE, after hydration, and stripped from the address bar.
 *
 * Reading it in a `useState` initializer painted a terminal failure into the
 * server HTML before a valid link had a chance to resolve (defect D1), and left
 * the token in the URL for the next person who copies it.
 *
 * `checking` is the only correct first state: it is what the server can paint
 * without guessing. The URL is the external store, so the read and the strip
 * happen in the subscription, never in a render or a setState-in-effect.
 */
export type LinkToken =
    | { state: 'checking' }
    | { state: 'token'; token: string }
    | { state: 'missing' }

/**
 * Split one parameter out of a search string without `URLSearchParams`
 * mutation order surprises. Pure, so the stripping rule has a test.
 */
export function stripSearchParam(
    search: string,
    param: string
): { value: string | null; rest: string } {
    const params = new URLSearchParams(search)
    const value = params.get(param)
    params.delete(param)
    const rest = params.toString()
    return { value, rest: rest === '' ? '' : `?${rest}` }
}

const CHECKING: LinkToken = { state: 'checking' }

/**
 * One resolution per parameter name per page load. The value is cached so the
 * store's snapshot keeps a stable identity, and so stripping the token cannot
 * make the next read report `missing`.
 *
 * ponytail: module cache — a client-side navigation to a second token link in
 * the same page load keeps the first answer. Mail links are full loads; upgrade
 * to a keyed reset on `usePathname` change if a soft token navigation appears.
 */
const LOOKUPS = new Map<string, LinkToken>()

function resolve(param: string): LinkToken {
    const cached = LOOKUPS.get(param)
    if (cached !== undefined) return cached

    const url = new URL(window.location.href)
    const { value, rest } = stripSearchParam(url.search, param)

    let resolved: LinkToken
    if (value === null || value === '') {
        resolved = { state: 'missing' }
    } else {
        window.history.replaceState(
            null,
            '',
            `${url.pathname}${rest}${url.hash}`
        )
        resolved = { state: 'token', token: value }
    }

    LOOKUPS.set(param, resolved)
    return resolved
}

export function useLinkToken(param = 'token'): LinkToken {
    const subscribe = React.useCallback(
        (listener: () => void) => {
            // Subscription runs after commit: the first paint stays `checking`,
            // then the resolved snapshot arrives as a normal store update.
            resolve(param)
            listener()
            return () => undefined
        },
        [param]
    )

    return React.useSyncExternalStore(
        subscribe,
        () => LOOKUPS.get(param) ?? CHECKING,
        () => CHECKING
    )
}
