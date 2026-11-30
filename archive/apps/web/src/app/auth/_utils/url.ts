'use client'

import * as React from 'react'

import { safeRedirectTarget } from './redirect'

/**
 * Read one query parameter without a suspending hook.
 *
 * `useSearchParams()` suspends during a client prerender, which pushed the
 * sign-in content out of its static shell. `window.location.search` holds the
 * same value once mounted, and is read lazily — inside an effect or an event
 * handler. Returns `undefined` during SSR.
 */
export function readUrlSearchParam(key: string): string | undefined {
    if (typeof window === 'undefined') return undefined
    return new URLSearchParams(window.location.search).get(key) ?? undefined
}

const subscribeNoop = (): (() => void) => () => undefined

/**
 * A URL parameter as an external-store snapshot: `undefined` in the server HTML
 * and on the first client pass (so both agree), the real value right after.
 *
 * This is the effect-free replacement for `useState` + `useEffect` reading
 * `window.location`, which the repo's React Compiler lint rejects. The snapshot
 * is a primitive, so its identity is stable without a cache.
 */
export function useSearchParam(key: string): string | undefined {
    return React.useSyncExternalStore(
        subscribeNoop,
        () => readUrlSearchParam(key),
        () => undefined
    )
}

/**
 * `returnTo`, `redirectTo` and `callbackUrl` are ONE contract (AUTH §3): the
 * first value present wins and it is validated by `safeRedirectTarget`.
 */
function requestedReturnTarget(): string | undefined {
    return (
        readUrlSearchParam('returnTo') ??
        readUrlSearchParam('redirectTo') ??
        readUrlSearchParam('callbackUrl')
    )
}

/** Post-sign-in destination, resolved at SUBMIT time. */
export function getPostSignInTarget(): string {
    return safeRedirectTarget(requestedReturnTarget())
}

/** The validated target the operator was sent away from, or `undefined`. */
export function readRequestedReturnTarget(): string | undefined {
    const raw = requestedReturnTarget()
    if (raw === undefined) return undefined
    const target = safeRedirectTarget(raw, '')
    return target === '' ? undefined : target
}

/** Render-safe form of `readRequestedReturnTarget`, for the door's copy/links. */
export function useRequestedReturnTarget(): string | undefined {
    const returnTo = useSearchParam('returnTo')
    const redirectTo = useSearchParam('redirectTo')
    const callbackUrl = useSearchParam('callbackUrl')
    const raw = returnTo ?? redirectTo ?? callbackUrl
    if (raw === undefined) return undefined
    const target = safeRedirectTarget(raw, '')
    return target === '' ? undefined : target
}

/** The `?error=CODE` a provider or a mail callback appended, render-safe. */
export function useUrlError(): string | null {
    return useSearchParam('error') ?? null
}

/** Drop one parameter (e.g. `error`) from the address bar during an event. */
export function clearUrlSearchParam(key: string): void {
    if (typeof window === 'undefined') return
    const url = new URL(window.location.href)
    url.searchParams.delete(key)
    window.history.replaceState(
        null,
        '',
        `${url.pathname}${url.search}${url.hash}`
    )
}
