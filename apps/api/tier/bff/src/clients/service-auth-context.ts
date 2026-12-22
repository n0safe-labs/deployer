import { AsyncLocalStorage } from 'node:async_hooks'

import { CLAIM_HEADER } from '@deployer/auth/server/claim-header'
import {
    ACTIVE_ORGANIZATION_HEADER,
    currentOrganizationId,
} from '@deployer/shared/core/modules/tenant/tenant-context'
import { outboundTraceHeaders } from '@deployer/shared/core/observability/propagation/propagation'

/**
 * The CALLER's identity, carried to the service clients the BFF fans out with.
 *
 * ── WHAT CHANGED, AND WHY (`ARCH-054`, `SEC-030`, `AUTH-057`) ───────────────
 * The BFF is an orchestrator, not a proxy: it calls services itself and composes the answers. The caller's cookie
 * cannot travel on those calls the way it travelled with a forwarded request, so this store used to relay the raw
 * cookie/authorization and every service re-resolved the session with the same secret. That made a stolen cookie
 * accepted by any `svc-*` port.
 *
 * Now the edge resolves the session ONCE per request and builds a `claimFor(audience)` function: each fan-out leg
 * presents a signed, 30 s, audience-bound actor claim minted for exactly the peer it reaches
 * (`@deployer/auth/server/actor-claim`). Permissions are not in it; a service resolves grants from the database, so
 * revocation stays immediate. The cookie still rides BESIDE the claim until services verify it (`AUTH-060`).
 *
 * ── WHY ASYNC LOCAL STORAGE AND NOT A PARAMETER ────────────────────────────
 * Threading `headers` through every orchestrator, helper and client is a parameter every function must accept and
 * none inspects. ALS binds the identity to the REQUEST: the edge seeds it once, the registry reads it per outgoing
 * call, and no orchestrator knows it exists.
 */
export type ServiceAuthContext = {
    /**
     * Mints the claim for one audience. Present only when the request has a session and the claim secret is
     * configured; a call to a peer outside that gets no claim (and therefore no way to be trusted as the user).
     */
    claimFor?: (audience: string) => string
    /**
     * TRANSITIONAL, deleted with `AUTH-060`: services still authenticate from the cookie, so it travels beside the
     * claim until the shared session middleware verifies the claim instead. Removing these three lines is the cutover.
     */
    cookie?: string
    authorization?: string
    apiKey?: string
    /** `x-service-account-token`, when the caller presented a service-account bearer through the BFF. */
    serviceAccountToken?: string
    /**
     * Trusted proxy headers captured at the BFF edge (only names configured in `API_KEY_TRUSTED_PROXY_HEADERS`),
     * forwarded so peers enforce the same API-key IP allowlist as the BFF.
     */
    trustedProxyHeaders?: Readonly<Record<string, string>>
}

const storage = new AsyncLocalStorage<ServiceAuthContext>()

/** Run `fn` with `auth` visible to every service client called inside it. */
export function runWithServiceAuth<T>(
    auth: ServiceAuthContext,
    fn: () => T
): T {
    return storage.run(auth, fn)
}

/** The identity for the in-flight request, or an empty set outside one. */
export function currentServiceAuth(): ServiceAuthContext {
    return storage.getStore() ?? {}
}

/**
 * Whether this fiber is outside any request.
 *
 * The metric sampler and the alert evaluator run on a background fiber, so
 * there is no ALS store at all. An anonymous REQUEST still has a store, even
 * an empty one, and must not be mistaken for a background worker.
 */
export function isBackgroundFiber(): boolean {
    return storage.getStore() === undefined
}

/**
 * The operator-provisioned background credential, or `undefined` when it is
 * unset or blank.
 *
 * The value is trimmed because a `.env` line with trailing whitespace is still
 * a configured key, while a whitespace-only value is not.
 */
export function backgroundApiKey(): string | undefined {
    const value = process.env.OBSERVABILITY_BACKGROUND_API_KEY
    if (value === undefined) return undefined
    const trimmed = value.trim()
    return trimmed === '' ? undefined : trimmed
}

/**
 * The headers to send on a fan-out leg addressed to `audience`.
 *
 * The claim is minted per leg because it is bound to the peer: a claim for `project` must not open `fleet`.
 *
 * Only these credentials travel — not the caller's full header set. Relaying everything would push the browser's
 * `accept-encoding`, `user-agent` and conditional headers onto an internal JSON call, where they mean nothing and
 * `content-length` in particular would make the service wait for bytes that are not coming.
 */
export function serviceAuthHeaders(audience?: string): Record<string, string> {
    const auth = currentServiceAuth()
    const headers: Record<string, string> = {}
    if (audience !== undefined && auth.claimFor !== undefined) {
        headers[CLAIM_HEADER] = auth.claimFor(audience)
    }
    // TRANSITIONAL (`AUTH-060`): delete these three once services verify the claim. Keeping them is what makes this
    // change deployable before the services' session middleware learns the claim.
    if (auth.cookie) headers.cookie = auth.cookie
    if (auth.authorization) headers.authorization = auth.authorization
    if (auth.serviceAccountToken) {
        headers['x-service-account-token'] = auth.serviceAccountToken
    }
    // The peer derives the caller's client IP from the same trusted proxy header it would have seen at the BFF edge;
    // without this an allowlisted API key would fail closed on every fan-out leg.
    if (auth.trustedProxyHeaders !== undefined) {
        for (const [name, value] of Object.entries(auth.trustedProxyHeaders)) {
            if (value !== '') headers[name] = value
        }
    }
    // The services' key plugin reads `x-api-key`; forwarding the caller's own keeps a key usable through the BFF.
    // A BACKGROUND FIBER (the metric sampler, the alert evaluator) has no ALS store at all: only that case may
    // fall back to the operator-provisioned key. An anonymous REQUEST still has a store (even an empty one), so a
    // public procedure can never borrow the background identity.
    const backgroundKey = backgroundApiKey()
    if (auth.apiKey) headers['x-api-key'] = auth.apiKey
    else if (isBackgroundFiber() && backgroundKey !== undefined) {
        headers['x-api-key'] = backgroundKey
    }
    // The tenant selection is the BFF's, not a client header: the services resolve every row against it.
    headers[ACTIVE_ORGANIZATION_HEADER] = currentOrganizationId()
    // W3C trace context rides every fan-out leg (direct OpenAPI and mesh alike): the service
    // continues the caller's trace instead of starting an unrelated one.
    return outboundTraceHeaders(headers)
}
