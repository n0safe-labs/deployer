/**
 * Utility functions to get the correct API URLs
 * Uses direct URLs bypassing Next.js proxy
 *
 * Browser: NEXT_PUBLIC_API_URL (public endpoint)
 * Server: API_URL (private Docker network endpoint)
 */

/**
 * The API origin for the page that is loaded.
 *
 * The browser ALWAYS calls the app it was served from, under `/api`. The catch-all Route
 * Handler proxies that path to the API over `API_URL` (the private network in compose, the
 * API URL otherwise), so the call is same-origin: no CORS, no per-domain configuration, and
 * the console works on `web.<domain>`, the loopback ports and a public host alike. A
 * deployment's API surface settings still publish a direct API host for non-browser
 * clients; the console does not depend on them.
 */
export function browserApiOrigin(): string {
    if (typeof window === 'undefined') return process.env.API_URL ?? ''
    return `${window.location.origin}/api`
}

/**
 * Get the base API URL based on execution context
 * @returns Base API URL (without trailing slash)
 */
export function getBaseApiUrl(): string {
    if (typeof window !== 'undefined') {
        // Browser: the same origin, proxied by Next to the API
        return browserApiOrigin()
    } else {
        // Server: use private API URL (Docker network)
        return process.env.API_URL ?? ''
    }
}

/**
 * The Better Auth client's base URL: the API base plus Better Auth's own base path.
 *
 * The client only appends its `basePath` when the `baseURL` has NO path, so
 * `origin/api` + a basePath was truncated to `origin/api/get-session`. Naming the full
 * `/api/api/auth` (which the `/api` route handler strips to the API's `/api/auth`) is the
 * shape the client expects.
 */
export function getAuthBaseUrl(): string {
    return `${getBaseApiUrl().replace(/\/$/, '')}/api/auth`
}

/**
 * Get the full API URL for a given path
 * @param path - API path (e.g., '/presentation/video', '/storage/files/image.png')
 * @returns Full API URL
 *
 * @example
 * getApiUrl('/presentation/video')
 * // Browser: 'http://localhost:3001/presentation/video'
 * // Server: 'http://api:3001/presentation/video'
 */
export function getApiUrl(path: string): string {
    const baseUrl = getBaseApiUrl()
    // Remove trailing slash from base and leading slash from path, then join
    const cleanBase = baseUrl.replace(/\/$/, '')
    const cleanPath = path.replace(/^\//, '')
    return `${cleanBase}/${cleanPath}`
}

/**
 * Get the full Auth API URL for a given path
 * @param path - Auth path (e.g., '/get-session', '/dev/login-as')
 * @returns Full Auth API URL
 *
 * @example
 * getAuthUrl('/get-session')
 * // Browser: 'http://localhost:3001/api/auth/get-session'
 * // Server: 'http://api:3001/api/auth/get-session'
 */
export function getAuthUrl(path: string): string {
    const baseUrl = getBaseApiUrl()
    const cleanBase = baseUrl.replace(/\/$/, '')
    const cleanPath = path.replace(/^\//, '')
    return `${cleanBase}/api/auth/${cleanPath}`
}
