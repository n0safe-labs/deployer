import z from 'zod/v4'

/**
 * A backend URL the platform ingress may publish.
 *
 * A URL target is how a runner that starts no Docker container (Kubernetes, Nomad)
 * makes its workload reachable: the supervised route carries the URL verbatim and the
 * lane config renders it as a Traefik load-balancer server. Only `http`/`https` are
 * accepted, and credentials are refused: Traefik would send the URL as the upstream
 * address, so an embedded `user:pass@` is a secret leak in the dynamic configuration,
 * not an authentication mechanism.
 */
const ROUTE_URL_PROTOCOLS = new Set(['http:', 'https:'])

/**
 * Validate a route URL and return it trimmed unchanged, or `null` when it is not an
 * absolute `http(s)` URL without credentials. Pure, so the same rule guards the
 * ingress schema and the runner that publishes the URL.
 */
export function parseRouteUrl(value: unknown): string | null {
    if (typeof value !== 'string') return null
    const trimmed = value.trim()
    if (trimmed === '') return null
    try {
        const parsed = new URL(trimmed)
        if (!ROUTE_URL_PROTOCOLS.has(parsed.protocol)) return null
        if (parsed.username !== '' || parsed.password !== '') return null
        if (parsed.hostname === '') return null
        // A fragment is never sent in a request; treat it as a malformed backend.
        if (parsed.hash !== '') return null
        return trimmed
    } catch {
        return null
    }
}

export const routeUrlSchema = z
    .string()
    .trim()
    .min(1)
    .refine((value) => parseRouteUrl(value) !== null, {
        message:
            'must be an absolute http/https URL without credentials or a fragment',
    })

export type RouteUrl = z.infer<typeof routeUrlSchema>
