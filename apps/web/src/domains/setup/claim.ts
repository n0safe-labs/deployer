'use client'

import { SETUP_CLAIM_HEADER } from '@deployer/bff-contracts'

/**
 * The setup claim token, as the browser holds it.
 *
 * It arrives once, in the URL the installer printed (`?claim=…`), and is kept in
 * `sessionStorage` — NOT localStorage: the claim proves access to the host's
 * console for THIS onboarding window, and it should not outlive the tab. It is
 * never sent to the API during normal operation; only the setup domain's
 * procedures read it.
 */
const STORAGE_KEY = 'deployer.setup.claim'

/** Read `?claim=` from a query string, or `null` when it is not there. */
export function setupClaimFromQuery(query: string): string | null {
    const value = new URLSearchParams(query).get('claim')
    return value === null || value.trim().length === 0 ? null : value.trim()
}

/**
 * Remember the claim from the URL, then return the token to use.
 *
 * A reload after the first visit has no `?claim=`; `sessionStorage` is what makes
 * that work without putting the token back in the address bar.
 */
export function adoptSetupClaim(query: string): string | null {
    const fromUrl = setupClaimFromQuery(query)
    if (fromUrl === null) return readSetupClaim()

    try {
        sessionStorage.setItem(STORAGE_KEY, fromUrl)
    } catch {
        // Private mode can refuse writes; the URL's own value is still usable.
    }

    // Take the token out of the address bar: a URL is what people screenshot,
    // bookmark and paste into a chat, and this one is proof of ownership.
    try {
        const url = new URL(window.location.href)
        url.searchParams.delete('claim')
        window.history.replaceState(
            null,
            '',
            `${url.pathname}${url.search}${url.hash}`
        )
    } catch {
        // No history API: the token stays in the URL. It is still stored.
    }

    return fromUrl
}

/** The claim this tab already holds, if any. */
export function readSetupClaim(): string | null {
    try {
        const stored = sessionStorage.getItem(STORAGE_KEY)
        return stored === null || stored.length === 0 ? null : stored
    } catch {
        return null
    }
}

/** The request context that carries the claim, or `undefined` when there is none. */
export function setupClaimContext(
    token: string | null
): { headers: Record<string, string> } | undefined {
    return token === null ? undefined : { headers: { [SETUP_CLAIM_HEADER]: token } }
}
