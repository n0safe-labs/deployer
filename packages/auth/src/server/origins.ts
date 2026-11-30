/**
 * The single list of origins this platform trusts, shared by Better Auth
 * (`trustedOrigins`) and by the API's CORS gateway.
 *
 * Both consumers answer the same question - "is this Origin first-party?" - so
 * they must read the same facts. Keeping the derivation here is what stopped
 * the two from drifting: the API used to build its allowlist from
 * `NEXT_PUBLIC_APP_URL`/`APP_URL`/`TRUSTED_ORIGINS` only, while Better Auth also
 * derived every `AUTH_BASE_DOMAIN` subdomain. A browser on
 * `http://web.deployer.localhost` therefore passed the auth check but failed the
 * preflight: the reflected origin came back WITHOUT
 * `Access-Control-Allow-Credentials`, and the browser reported
 * `PreflightInvalidAllowCredential`.
 */

export interface TrustedOriginsEnv {
    APP_URL?: string
    NEXT_PUBLIC_APP_URL?: string
    TRUSTED_ORIGINS?: string
    AUTH_BASE_DOMAIN?: string
    BASE_URL?: string
}

/** Strip the trailing slash so `https://a/` and `https://a` compare equal. */
const normalizeOrigin = (origin: string): string => origin.replace(/\/$/, '')

/** The console and API hostnames of the parent domain `hostname` belongs to. */
export const siblingHostnamesForHost = (hostname: string): string[] => {
    const parent = hostname.replace(/^[^.]+\./, '')
    if (!parent.includes('.') || parent === hostname) return []
    return ['', 'web', 'dashboard', 'setup', 'api'].map((label) =>
        label === '' ? parent : `${label}.${parent}`
    )
}

/** The siblings of `hostname` as origins in `protocol`. */
export const siblingOriginsForHost = (
    hostname: string,
    protocol: string
): string[] => {
    const scheme = protocol.endsWith(':') ? protocol : `${protocol}:`
    return siblingHostnamesForHost(hostname).map(
        (host) => `${scheme}//${host}`
    )
}

/** `siblingOriginsForHost` for a URL or an `Origin` header value. */
export const platformSiblingOrigins = (url: string): string[] => {
    try {
        const parsed = new URL(url)
        return siblingOriginsForHost(parsed.hostname, parsed.protocol)
    } catch {
        return []
    }
}

/**
 * The origin the request was addressed to, as the browser sees it.
 *
 * A public request reaches the API as plain HTTP (TLS ends at the edge) and may be
 * delivered by a proxy (Next's rewrite) with its own Host, so the forwarded host/proto
 * win when a trusted proxy set them.
 */
export const originOfRequest = (request: Request): string | null => {
    const forwardedHost = request.headers.get('x-forwarded-host')?.trim()
    const forwardedProto = request.headers.get('x-forwarded-proto')?.trim()
    try {
        const url = new URL(request.url)
        const host =
            forwardedHost !== undefined && forwardedHost !== ''
                ? forwardedHost
                : url.host
        const proto =
            forwardedProto !== undefined && forwardedProto !== ''
                ? forwardedProto
                : url.protocol.replace(':', '')
        return `${proto}://${host}`
    } catch {
        return null
    }
}

/**
 * The candidate (`Origin`/`Referer`) when it is the SAME host the request was addressed
 * to, scheme taken from the candidate. Same-origin is always first-party; sibling
 * matching (`web.` ↔ `api.`) is `originSiblingOfRequest`.
 */
export const originMatchedToRequest = (
    request: Request,
    candidate: string | null
): string | null => {
    if (candidate === null || candidate === '') return null
    try {
        const other = new URL(candidate)
        const url = new URL(request.url)
        const forwardedHost = request.headers.get('x-forwarded-host')?.trim()
        const host = (
            forwardedHost !== undefined && forwardedHost !== ''
                ? forwardedHost
                : url.hostname
        )
            .split(':')[0]
            ?.toLowerCase()
        return host !== undefined && other.hostname.toLowerCase() === host
            ? `${other.protocol}//${other.host}`
            : null
    } catch {
        return null
    }
}

/**
 * The origin `candidate` (an `Origin` or `Referer` header) when it is a sibling of
 * the host `requestUrl` was addressed to, else null.
 *
 * Host-only comparison on purpose: TLS terminates at the edge, so the request Better
 * Auth sees is plain HTTP while the browser's origin is HTTPS. Comparing schemes
 * would reject exactly the public domain this exists for.
 */
export const originSiblingOfRequest = (
    requestUrl: string,
    candidate: string | null
): string | null => {
    if (candidate === null || candidate === '') return null
    try {
        const self = new URL(requestUrl).hostname
        const other = new URL(candidate)
        return siblingHostnamesForHost(self).includes(other.hostname)
            ? `${other.protocol}//${other.host}`
            : null
    } catch {
        return null
    }
}

/**
 * Every first-party origin, normalized and de-duplicated.
 *
 * @returns `[]` when nothing is configured — callers decide the fallback.
 */
export const buildTrustedOrigins = (env: TrustedOriginsEnv): string[] => {
    const {
        APP_URL,
        NEXT_PUBLIC_APP_URL,
        TRUSTED_ORIGINS,
        AUTH_BASE_DOMAIN,
        BASE_URL,
    } = env

    const origins: string[] = []
    const push = (origin: string): void => {
        const normalized = normalizeOrigin(origin)
        if (normalized && !origins.includes(normalized))
            origins.push(normalized)
    }

    // The public web app URL the browser uses.
    if (NEXT_PUBLIC_APP_URL) push(NEXT_PUBLIC_APP_URL)

    // The private Docker-network URL the web requests come from internally.
    if (APP_URL) push(APP_URL)

    // Explicit extras.
    if (TRUSTED_ORIGINS) {
        for (const origin of TRUSTED_ORIGINS.split(',')) {
            const trimmed = origin.trim()
            if (trimmed) push(trimmed)
        }
    }

    // ── EVERY SUBDOMAIN OF THE PLATFORM IS TRUSTED, NOT JUST api/web ──────
    // `TRUSTED_ORIGINS` defaults to plain `http://localhost:3000` in every dev
    // profile, but the browser's origin is `http://<service>.deployer.localhost`.
    // `AUTH_BASE_DOMAIN` states the deployment's canonical parent domain, and the
    // same subdomains are first-party on every other domain the stack answers on
    // (see `siblingOriginsForHost`). Session cookies are host-only, so this list
    // grants CORS/CSRF trust per origin, not a shared cookie.
    if (AUTH_BASE_DOMAIN) {
        const parent = AUTH_BASE_DOMAIN.startsWith('.')
            ? AUTH_BASE_DOMAIN
            : `.${AUTH_BASE_DOMAIN}`
        const scheme = BASE_URL?.startsWith('https://') ? 'https' : 'http'
        // The bare parent plus the platform hostnames. Explicit names rather
        // than a wildcard: Better Auth matches strings, and listing them keeps
        // the trusted set auditable.
        // `dashboard` is the console; the API answers on `api` now that it is the only one.
        // platform hostnames like the others, so a sign-in from `dashboard.<domain>` is first-party.
        // Without them Better Auth refused it with `Invalid origin` (a 403) while the CORS gateway,
        // which reads the raw environment, let the request through.
        for (const host of ['', 'web', 'api', 'setup', 'docs', 'dashboard']) {
            push(
                `${scheme}://${host === '' ? parent.slice(1) : `${host}${parent}`}`
            )
        }
    }

    return origins
}
