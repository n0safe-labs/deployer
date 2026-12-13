import { createORPCClient } from '@orpc/client'
import { oc } from '@orpc/contract'
import { OpenAPILink } from '@orpc/openapi/fetch'

import { setupAppContract } from '@deployer/bff-contracts'

import { SetupClaimLinkPlugin } from '../claim/claim'

import type { RouterContractClient } from '@orpc/contract'

/**
 * The wizard's typed client for the orchestrator's `/setup/*` surface.
 *
 * `setupAppContract` is the orchestrator's own contract (`@deployer/bff-contracts` is deleted at
 * cutover; this import is the only place to repoint). It is nested under `setup` exactly as the
 * old app composed it, so the paths come out as `/setup/state`, `/setup/trigger`, and so on.
 *
 * Same origin as the page: the browser calls `/setup/*` on the origin that served it, and the
 * Route Handler forwards it. The install stream is NOT read through this client (see
 * `use-setup-stream.ts`); every other procedure is a plain request.
 */
const appContract = oc.router({ setup: setupAppContract })

export type SetupClient = RouterContractClient<typeof appContract>

/** Unary calls get a deadline; a request in flight when an ingress swap happens is never answered. */
const REQUEST_DEADLINE_MS = 20_000

/**
 * ── BOUNDED, BECAUSE AN INGRESS SWAP LEAVES SOCKETS OPEN ─────────────────────
 * During the handover the entry port changes owner. A request in flight at that moment is neither
 * answered nor closed, so a bare `fetch` leaves TanStack Query `pending` for ever and the final
 * screen waits on a promise nothing will settle.
 */
function fetchWithDeadline(
    input: string | URL | Request,
    init?: RequestInit
): Promise<Response> {
    const controller = new AbortController()
    const timer = setTimeout(() => {
        controller.abort()
    }, REQUEST_DEADLINE_MS)
    // The caller's own cancellation still wins: forward it to the deadline's controller.
    const outer =
        init?.signal ?? (input instanceof Request ? input.signal : null)
    outer?.addEventListener('abort', () => {
        controller.abort()
    })
    return fetch(input, {
        ...init,
        credentials: 'include',
        signal: controller.signal,
    }).finally(() => {
        clearTimeout(timer)
    })
}

const link = new OpenAPILink(appContract, {
    origin: typeof window === 'undefined' ? undefined : window.location.origin,
    fetch: (input, init) => fetchWithDeadline(input, init),
    plugins: [new SetupClaimLinkPlugin()],
})

export const setupClient: SetupClient = createORPCClient(link)
