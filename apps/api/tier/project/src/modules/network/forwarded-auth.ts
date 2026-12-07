import { Effect } from 'effect'

import { HttpRequest, headerOf } from '@n0safe-labs/effect-core'

/** The credentials a fan-out leg presents to the peer. */
export type ForwardedAuthHeaders = Readonly<Record<string, string>>

/**
 * The caller's credentials, taken from the request this service is answering.
 *
 * ── WHY FORWARD INSTEAD OF MINT (ARCH-057) ─────────────────────────────────
 * Fleet's DNS procedures authenticate the CALLER (`requireAuth()` plus the
 * platform-operator role). `project` has no identity of its own to present, and
 * a system-actor claim would be refused by those procedures, so the only
 * credential fleet will accept is the one the request already carries. The BFF
 * forwards it to `project` for exactly the same reason; `project` has to keep it
 * travelling to `fleet` or every DNS call is an anonymous 401.
 *
 * `HttpRequest` is supplied per call by the oRPC boundary, so two overlapping
 * requests cannot see each other's headers.
 *
 * Only the three credentials travel: relaying every header would push the
 * browser's `accept-encoding`/`content-length` onto an internal JSON call.
 */
export function forwardedAuthHeaders(): Effect.Effect<
    ForwardedAuthHeaders,
    never,
    HttpRequest
> {
    return Effect.gen(function* () {
        const request = yield* HttpRequest
        const headers: Record<string, string> = {}

        const cookie = headerOf(request, 'cookie')
        if (cookie !== undefined) headers.cookie = cookie
        const authorization = headerOf(request, 'authorization')
        if (authorization !== undefined) headers.authorization = authorization
        const apiKey = headerOf(request, 'x-api-key')
        if (apiKey !== undefined) headers['x-api-key'] = apiKey

        return headers
    })
}
