import { AsyncLocalStorage } from 'node:async_hooks'

import {
    edgeUse,
    type HttpEdgeEntry,
} from '../../../server/http-edge/http-edge'

import type { IncomingHttpHeaders } from 'node:http'

/**
 * The tenant of the request in flight.
 *
 * ── WHY ASYNC LOCAL STORAGE ────────────────────────────────────────────────
 * Every repository query needs the active organization, and threading it through each service, controller and
 * repository method would add a parameter that none of them interprets. ALS binds it to the REQUEST: the edge
 * seeds it once from the cookie/header, a repository reads it with `currentOrganizationId()`, and no layer in
 * between knows it exists.
 *
 * ── WHY THE COOKIE AND THE INTERNAL HEADER ─────────────────────────────────
 * The browser selects its organization with a cookie. The BFF never trusts a client header for anything but the
 * cookie's own value, and forwards that choice to its peers as `x-organization-id` (`serviceAuthHeaders`). A
 * service therefore reads the header first; a direct call (a probe, a setup action, a spec) may carry only the
 * cookie. Both are validated: an id is an opaque text key, not a path, and a request that presents junk falls
 * back to the default organization instead of reaching a query.
 *
 * ── WHY A DEFAULT AND NOT AN ERROR ─────────────────────────────────────────
 * A single-tenant install has no cookie and no header. Returning the default organization there preserves the
 * behavior every row had before tenancy existed; an empty org would turn every list into an empty page. There is
 * deliberately no "platform admin" bypass: an admin switches organizations by changing the cookie, and the
 * repository still filters by the resulting id.
 *
 * An authenticated session's own organization is authoritative. When the auth middleware establishes one it
 * calls `setCurrentOrganizationId`, overriding the requested header/cookie/default for this request.
 */
export const ACTIVE_ORGANIZATION_COOKIE = 'deployer.organization'
export const ACTIVE_ORGANIZATION_HEADER = 'x-organization-id'
export const DEFAULT_ORGANIZATION_ID = '00000000-0000-0000-0000-000000000001'

/**
 * The accepted id shape: opaque text keys (a UUID, Better Auth's generated ids) — a letter or digit first, then
 * letters, digits, `_` and `-`, at most 64 characters. Anything else is junk and never reaches a query.
 */
const ORGANIZATION_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/

type TenantContext = { organizationId: string }

const storage = new AsyncLocalStorage<TenantContext>()

/** Run `fn` with `organizationId` as the active tenant for every repository call inside it. */
export function runWithTenant<T>(organizationId: string, fn: () => T): T {
    return storage.run(
        {
            organizationId:
                validOrganizationId(organizationId) ?? DEFAULT_ORGANIZATION_ID,
        },
        fn
    )
}

/** The organization of the request in flight, or the default organization outside one. */
export function currentOrganizationId(): string {
    return storage.getStore()?.organizationId ?? DEFAULT_ORGANIZATION_ID
}

/**
 * Override the active tenant for the current request only. Returns false outside a request; never leaks into
 * another request's store.
 */
export function setCurrentOrganizationId(organizationId: string): boolean {
    const store = storage.getStore()
    if (store === undefined) return false
    store.organizationId =
        validOrganizationId(organizationId) ?? DEFAULT_ORGANIZATION_ID
    return true
}

/**
 * The organization a request asks for: the internal header first, then the cookie, then the default.
 *
 * A header a proxy joined into `a, b` (or any other junk) is invalid and falls through to the cookie rather than
 * reaching a query; the same is true of a malformed cookie. An authenticated session's organization overrides
 * this choice in the auth middleware (`setCurrentOrganizationId`).
 */
export function organizationIdOf(headers: Headers): string {
    return (
        validOrganizationId(headers.get(ACTIVE_ORGANIZATION_HEADER)) ??
        validOrganizationId(cookieValue(headers, ACTIVE_ORGANIZATION_COOKIE)) ??
        DEFAULT_ORGANIZATION_ID
    )
}

/** The valid explicit tenant header only, or null when absent or junk (never the cookie or default). */
export function explicitOrganizationIdOf(headers: Headers): string | null {
    return validOrganizationId(headers.get(ACTIVE_ORGANIZATION_HEADER))
}

/**
 * The HTTP edge that seeds the tenant context for the request.
 *
 * Mounted per app (`edge: [tenantEdge()]`) rather than discovered from the container: the edge is part of the
 * process's composition root, and a service that does not mount it still gets the default organization.
 */
export function tenantEdge(): HttpEdgeEntry {
    return edgeUse('tenant-context', (req, _res, next) => {
        runWithTenant(organizationIdOf(webHeadersOf(req.headers)), next)
    })
}

function validOrganizationId(
    candidate: string | null | undefined
): string | null {
    if (candidate === null || candidate === undefined) return null
    const trimmed = candidate.trim()
    return ORGANIZATION_ID.test(trimmed) ? trimmed : null
}

/** One cookie value, without trusting the rest of the header. */
function cookieValue(headers: Headers, name: string): string | null {
    const raw = headers.get('cookie')
    if (raw === null || raw === '') return null
    for (const part of raw.split(';')) {
        const separator = part.indexOf('=')
        if (separator === -1) continue
        if (part.slice(0, separator).trim() !== name) continue
        const value = part.slice(separator + 1).trim()
        // A cookie may be quoted; the quotes are framing, not part of the id.
        const unquoted =
            value.length >= 2 && value.startsWith('"') && value.endsWith('"')
                ? value.slice(1, -1)
                : value
        try {
            return decodeURIComponent(unquoted)
        } catch {
            // A malformed escape is not an id; the caller validates the raw text.
            return unquoted
        }
    }
    return null
}

/** Express hands us a plain object; the reader is written against the web `Headers` contract. */
function webHeadersOf(raw: IncomingHttpHeaders): Headers {
    const headers = new Headers()
    for (const [name, value] of Object.entries(raw)) {
        if (value === undefined) continue
        headers.set(name, Array.isArray(value) ? value.join(', ') : value)
    }
    return headers
}
