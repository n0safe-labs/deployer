/**
 * Lane config builder — turns routes × lanes into the Traefik dynamic configuration
 * every ingress task polls from the API.
 *
 * Pure: no env, no database, no Docker. The inputs are the lanes the operator
 * enabled, the base domain of each lane and the routes; the output is the exact
 * object Traefik receives. That is what makes "which lanes can reach this route?"
 * auditable by reading one function and testable without a cluster.
 *
 * ── THE RULES ───────────────────────────────────────────────────────────────
 *   - one router per (route, lane), bound to that lane's entrypoint ONLY — a
 *     router on `local` can never answer a request that arrived on `public`;
 *   - a route's `visibility` picks its lanes (`lanesForVisibility`): a `private`
 *     route simply has no public router, so the public lane 404s it;
 *   - generated hosts are `<label>.<lane domain>`; explicit hosts (custom domains,
 *     a node's public address) exist on the PUBLIC lane only, because they are
 *     public DNS names by definition;
 *   - when the public edge asks Traefik to serve HTTPS itself (`acme`, e.g. the
 *     `direct` edge with TLS) the public routers sit on `public-tls` with the ACME
 *     resolver (plain `public` redirects there at the entrypoint level). An edge
 *     that terminates TLS itself (a tunnel) keeps them on plain `public`.
 */

import {
    lanesForVisibility,
    type IngressLane,
    type IngressLanes,
    type RouteVisibility,
} from '@deployer/contracts-entities/entities/ingress/index'

/** Name of the ACME resolver declared in the ingress's static arguments (used on `public-tls`). */
export const TRAEFIK_ACME_RESOLVER = 'letsencrypt'

/** Traefik entrypoints, one per lane. Container ports — never published except `direct`. */
export const LANE_ENTRYPOINTS = {
    /**
     * The local lane keeps :80 so everything that dials `deployer-traefik:80` on the overlay still lands on it.
     *
     * The entrypoint is named `web`, not `local`: the setup handover's files and the docker-label routers (both
     * outside the lane contract) were written against Traefik's traditional `web` name, and two names cannot share
     * :80. The LANE is still `local`; only the Traefik listener it resolves to is named for the convention.
     */
    local: { name: 'web', port: 80 },
    private: { name: 'private', port: 8001 },
    public: { name: 'public', port: 8002 },
    publicTls: { name: 'public-tls', port: 8443 },
} as const

/** One route the ingress publishes, independent of lanes. */
export type LaneRoute = {
    /** Unique router-name base (`[a-z0-9-]`). Routers are `<name>-<lane>`. */
    name: string
    /** Subdomains on the generated lane domains (`api` → `api.deployer.localhost`). */
    labels: readonly string[]
    /** Explicit FQDNs served on the PUBLIC lane only (custom domains, public address). */
    publicHosts?: readonly string[]
    /**
     * Publish ONLY `publicHosts` on the public lane (no generated `<label>.<domain>`
     * there). Used when an operator names an explicit platform host.
     */
    publicHostOnly?: boolean
    visibility: RouteVisibility
    /** Service (backend) name, shared by every lane's router. */
    service: string
    /** Appended to the host rule, e.g. "&& PathPrefix(`/manage/web-app`)". */
    ruleSuffix?: string
    /** A suffix added on the PUBLIC lane only (a public surface may take a path). */
    publicRuleSuffix?: string
    middlewares?: readonly string[]
    /** Middlewares added on the PUBLIC lane only (the API's strip-prefix). */
    publicMiddlewares?: readonly string[]
    priority?: number
}

export type LaneDomains = {
    local: string
    private: string
    /** Null when no public lane is enabled. */
    public: string | null
}

/**
 * A service's backend(s). A single URL is a plain load balancer; a weighted
 * list is a Traefik weighted service (two or more backends, relative weights).
 */
export type LaneService =
    | string
    | {
          readonly weighted: readonly {
              readonly name: string
              readonly url: string
              readonly weight: number
          }[]
      }

export type LaneConfigInput = {
    lanes: IngressLanes
    domains: LaneDomains
    routes: readonly LaneRoute[]
    /** Service name → backend URL or weighted backends. */
    services: Readonly<Record<string, LaneService>>
    /** Middleware name → raw Traefik middleware definition. */
    middlewares?: Readonly<Record<string, unknown>>
    /** ACME resolver name used on `public-tls`. */
    tlsResolver: string
    /** The public edge wants Traefik to obtain certificates (`EdgeIngressPlan.tls === "acme"`). */
    publicAcme: boolean
}

type TraefikRouter = {
    rule: string
    service: string
    entryPoints: string[]
    middlewares?: string[]
    priority?: number
    tls?: { certResolver: string }
}

export type LaneTraefikService =
    | { loadBalancer: { servers: { url: string }[] } }
    | {
          weighted: {
              services: { name: string; weight: number }[]
          }
      }

export type LaneTraefikConfig = {
    http: {
        routers: Record<string, TraefikRouter>
        services: Record<string, LaneTraefikService>
        middlewares?: Record<string, unknown>
        /**
         * Traefik's dynamic `http.serversTransport` map (singular key, as Traefik
         * names it). Built only when a published chain carries a service policy
         * (`timeout`); static platform routes have none.
         */
        serversTransport?: Record<string, Record<string, unknown>>
    }
    /** Dynamic TLS policy: options, uploaded certificates and stores. */
    tls?: {
        options?: Record<
            string,
            {
                minVersion?: string
                maxVersion?: string
                cipherSuites?: string[]
            }
        >
        certificates?: {
            certFile: string
            keyFile: string
            stores?: string[]
        }[]
        stores?: Record<
            string,
            {
                defaultCertificate?: {
                    certFile: string
                    keyFile: string
                }
            }
        >
    }
}

function hostRule(hosts: readonly string[]): string {
    const unique = [...new Set(hosts)]
    const parts = unique.map((host) => `Host(\`${host}\`)`)
    const [only] = parts
    return parts.length === 1 && only !== undefined
        ? only
        : `(${parts.join(' || ')})`
}

function laneHosts(
    route: LaneRoute,
    lane: IngressLane,
    domains: LaneDomains
): string[] {
    const domain =
        lane === 'local'
            ? domains.local
            : lane === 'private'
              ? domains.private
              : domains.public
    const generated =
        domain === null
            ? []
            : lane === 'public' && route.publicHostOnly === true
              ? []
              : route.labels.map((label) => `${label}.${domain}`)
    return lane === 'public'
        ? [...generated, ...(route.publicHosts ?? [])]
        : generated
}

/** Build the dynamic configuration for every route on every lane it is visible on. */
export function buildLaneTraefikConfig(
    input: LaneConfigInput
): LaneTraefikConfig {
    const routers: Record<string, TraefikRouter> = {}
    const referenced = new Set<string>()
    const tls = input.publicAcme && input.lanes.public !== null

    for (const route of input.routes) {
        if (input.services[route.service] === undefined) continue
        for (const lane of lanesForVisibility(route.visibility, input.lanes)) {
            const hosts = laneHosts(route, lane, input.domains)
            if (hosts.length === 0) continue
            const publicOnly = lane === 'public'
            const suffix = [
                route.ruleSuffix,
                publicOnly ? route.publicRuleSuffix : undefined,
            ]
                .filter((part): part is string => part !== undefined)
                .join(' ')
            const middlewares = [
                ...(route.middlewares ?? []),
                ...(publicOnly ? (route.publicMiddlewares ?? []) : []),
            ]
            const router: TraefikRouter = {
                rule:
                    suffix === ''
                        ? hostRule(hosts)
                        : `${hostRule(hosts)} ${suffix}`,
                service: route.service,
                entryPoints: [
                    lane === 'public' && tls
                        ? LANE_ENTRYPOINTS.publicTls.name
                        : LANE_ENTRYPOINTS[lane].name,
                ],
            }
            if (middlewares.length > 0) router.middlewares = middlewares
            if (route.priority !== undefined) router.priority = route.priority
            if (lane === 'public' && tls)
                router.tls = { certResolver: input.tlsResolver }
            routers[`${route.name}-${lane}`] = router
            referenced.add(route.service)
        }
    }

    const services: LaneTraefikConfig['http']['services'] = {}
    for (const name of [...referenced].sort()) {
        const backend = input.services[name]
        if (backend === undefined) continue
        if (typeof backend === 'string') {
            services[name] = { loadBalancer: { servers: [{ url: backend }] } }
            continue
        }
        // Traefik expresses weights through a weighted service whose members
        // are ordinary load-balancer services, one per backend.
        const members = backend.weighted.filter((member) => member.weight > 0)
        if (members.length === 0) continue
        if (members.length === 1) {
            const only = members[0]
            if (only === undefined) continue
            services[name] = {
                loadBalancer: { servers: [{ url: only.url }] },
            }
            continue
        }
        services[name] = {
            weighted: {
                services: members.map((member) => ({
                    name: member.name,
                    weight: member.weight,
                })),
            },
        }
        for (const member of members) {
            services[member.name] = {
                loadBalancer: { servers: [{ url: member.url }] },
            }
        }
    }

    const config: LaneTraefikConfig = { http: { routers, services } }
    if (
        input.middlewares !== undefined &&
        Object.keys(input.middlewares).length > 0
    ) {
        config.http.middlewares = { ...input.middlewares }
    }
    return config
}
