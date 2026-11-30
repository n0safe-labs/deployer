/**
 * CORS utility functions for handling origin validation and normalization
 */

import {
    buildTrustedOrigins,
    siblingOriginsForHost,
} from '@deployer/auth/server/origins'

/**
 * Normalize URL by removing trailing slash
 * @param url - The URL to normalize
 * @returns The normalized URL without trailing slash
 */
export const normalizeUrl = (url: string): string => url.replace(/\/$/, '')

/**
 * Build list of allowed origins from environment variables.
 *
 * Delegates to `buildTrustedOrigins` so the CORS allowlist and Better Auth's
 * `trustedOrigins` are THE SAME LIST. They used to be derived separately: this
 * function ignored `AUTH_BASE_DOMAIN`, so `http://web.deployer.localhost` was
 * not allowlisted, the preflight fell through to the credential-free token path,
 * and the browser rejected the response with
 * `PreflightInvalidAllowCredential` (an allow-origin with no allow-credentials on
 * a request the browser treats as credentialed).
 *
 * @param env - Environment variables object
 * @returns Array of normalized allowed origins (defaults to localhost:3000)
 */
export const buildAllowedOrigins = (env: {
    NEXT_PUBLIC_APP_URL?: string
    APP_URL?: string
    TRUSTED_ORIGINS?: string
    AUTH_BASE_DOMAIN?: string
    BASE_URL?: string
}): string[] => {
    const origins = buildTrustedOrigins(env)
    // Fallback to localhost:3000 if no origins configured
    return origins.length > 0 ? origins : ['http://localhost:3000']
}

/**
 * Check if origin matches localhost patterns
 * Used in development mode to be more permissive
 * @param origin - The origin to check
 * @returns True if origin is a localhost variant
 */
export const isLocalhostOrigin = (origin: string): boolean => {
    const localhostPattern = /^https?:\/\/localhost(:\d+)?$/
    const ipPattern = /^https?:\/\/127\.0\.0\.1(:\d+)?$/
    return localhostPattern.test(origin) || ipPattern.test(origin)
}

// ─── API-centric CORS policy ────────────────────────────────────────────────
// Cross-origin trust moved from static origin lists to possession of an
// app-instance token (X-App-Instance-Token header). Because that path is
// credential-free (no cookies), reflecting any origin WITHOUT the credentials
// flag is safe: attacker pages cannot read privileged responses they cannot
// authenticate against, and browsers refuse credentials on non-allowlisted
// reflections anyway.

/** The app-instance identity header — statically allowed on every preflight. */
const APP_INSTANCE_TOKEN_HEADER = 'x-app-instance-token'

/** Headers allowed on cross-origin API requests. */
export const CORS_ALLOWED_HEADERS = [
    'Content-Type',
    'Authorization',
    'Cookie',
    APP_INSTANCE_TOKEN_HEADER,
]

export type CorsDecision = {
    /** Reflect the requesting origin in Access-Control-Allow-Origin. */
    allowOrigin: boolean
    /** Emit Access-Control-Allow-Credentials (cookie-capable flows). */
    allowCredentials: boolean
}

/**
 * The console hostnames of the domain this request arrived on, in the origin's scheme.
 *
 * `Host: api.deployer.sebille.dev` + `Origin: https://web.deployer.sebille.dev` must
 * be credentialed CORS: the two are the same deployment. A host too shallow to have
 * a parent (`api.localhost`, an IP) contributes nothing.
 */
const platformSiblingsOfRequest = (
    apiHost: string | undefined,
    origin: string
): string[] => {
    if (apiHost === undefined || apiHost === '') return []
    const hostname = apiHost.split(':')[0] ?? ''
    if (hostname === '') return []
    let protocol: string
    try {
        protocol = new URL(origin).protocol
    } catch {
        return []
    }
    return siblingOriginsForHost(hostname, protocol).map(normalizeUrl)
}

/**
 * Decide the CORS response for a request origin under the api-centric model.
 *
 * Priority order:
 *   1. No Origin header        → same-origin/no-cors; no CORS headers needed.
 *   2. Allowlisted origin      → full reflection WITH credentials.
 *   3. Dev + localhost variant → full reflection WITH credentials.
 *   4. Cross-origin WITH cookies from an untrusted origin → BLOCKED.
 *   5. Cross-origin cookie-free (token path) → reflection WITHOUT credentials.
 *
 * Rule 4 is the security boundary: stolen/ambient cookies can never be used
 * cross-origin to read responses, because untrusted origins carrying cookies
 * get no CORS headers at all. Rule 5 is what makes BYO web apps on unknown
 * origins work without any server-side configuration.
 */
export const resolveCorsDecision = (input: {
    origin: string | undefined
    hasCookieHeader: boolean
    allowedOrigins: string[]
    isDevelopment: boolean
    /**
     * The request's own `Host` (`api.<parent>`). Its console siblings (`web.<parent>`,
     * `setup.<parent>`) are first-party for this request, which is what lets one
     * instance serve several domains. Safe to read from the header: a browser sends
     * the host it resolved, and our cookies live on that same host, so a forged
     * `Host` gains no ambient credential.
     */
    apiHost?: string
}): CorsDecision => {
    const { origin, hasCookieHeader, allowedOrigins, isDevelopment } = input

    // 1. Same-origin / curl / server-to-server — CORS is irrelevant.
    if (!origin) {
        return { allowOrigin: false, allowCredentials: false }
    }

    const normalized = normalizeUrl(origin)
    const siblings = platformSiblingsOfRequest(input.apiHost, normalized)
    const isAllowlisted =
        allowedOrigins.includes(normalized) ||
        siblings.includes(normalized) ||
        (isDevelopment && isLocalhostOrigin(normalized))

    // 2./3. Trusted surfaces keep their credentialed cookie flows.
    if (isAllowlisted) {
        return { allowOrigin: true, allowCredentials: true }
    }

    // 4. Untrusted origin trying to ride ambient credentials — hard block.
    if (hasCookieHeader) {
        return { allowOrigin: false, allowCredentials: false }
    }

    // 5. Credential-free token path (BYO web apps, any origin).
    return { allowOrigin: true, allowCredentials: false }
}
