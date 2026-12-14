import { SETUP_CLAIM_HEADER } from '../../claim-constants'

import type { ClientContext } from '@orpc/client'
import type {
    StandardLinkOptions,
    StandardLinkPlugin,
} from '@orpc/client/standard'

/**
 * The setup claim token, as this tab holds it.
 *
 * The installer prints `setup.<host>/?claim=...`. The edge (`src/proxy.ts`) exchanges that link
 * for an HttpOnly cookie and redirects without the token, which is how a normal visit works: this
 * tab then never sees the token, and the cookie rides along on every same-origin call.
 *
 * This module is the other half, for a link that reaches the page with `?claim=` still on it (a
 * dev server without the edge, a pasted URL): the token is adopted ONCE from the address bar and
 * kept in `sessionStorage`, not `localStorage`, because it belongs to this onboarding window, and
 * a reload must keep working without the token going back through the address bar. The link
 * plugin below then sends it as `x-setup-claim` on every call.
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
 * The token is then REMOVED from the address bar: a URL is the thing people screenshot, bookmark
 * and paste into a chat, and this one is a credential.
 */
export function adoptSetupClaim(query: string): string | null {
    const fromUrl = setupClaimFromQuery(query)
    if (fromUrl === null) return readSetupClaim()

    try {
        sessionStorage.setItem(STORAGE_KEY, fromUrl)
    } catch {
        // Private mode can refuse writes; the URL's own value is still usable.
    }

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
    if (typeof window === 'undefined') return null
    try {
        const stored = sessionStorage.getItem(STORAGE_KEY)
        return stored === null || stored.length === 0 ? null : stored
    } catch {
        return null
    }
}

/**
 * Attaches the claim to every call this app makes.
 *
 * A LINK PLUGIN rather than a per-call context: the token is needed on `triggerInitialize`,
 * `probeDatabase`, `joinMesh`, `issueMeshToken` and `getPreflight`, and the procedure that gains
 * the requirement next is exactly the one someone would forget. The orchestrator ignores the
 * header where it is not required, so sending it unconditionally is the cheap correct answer.
 */
export class SetupClaimLinkPlugin<
    T extends ClientContext,
> implements StandardLinkPlugin<T> {
    public readonly name = 'setup-claim'

    init(link: StandardLinkOptions<T>): StandardLinkOptions<T> {
        const transportInterceptors = link.transportInterceptors ?? []

        return {
            ...link,
            transportInterceptors: [
                ...transportInterceptors,
                async (options) => {
                    const claim = readSetupClaim()
                    if (claim !== null) {
                        options.request.headers = {
                            ...options.request.headers,
                            [SETUP_CLAIM_HEADER]: claim,
                        }
                    }
                    return options.next(options)
                },
            ],
        }
    }
}
