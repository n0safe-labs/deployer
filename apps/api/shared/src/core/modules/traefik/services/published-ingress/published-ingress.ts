/**
 * Publishing lanes into the live Traefik configuration.
 *
 * The fleet tier compiles one document per lane (`local`, `private`, `public`) and stores the
 * active document per `(environment, lane)` in `ingress_lane_publications`. The platform's own
 * static routes are still built first and stay authoritative; this module folds the published
 * documents in behind them:
 *
 *   - every published name is prefixed `pub-` so it cannot collide with a static name;
 *   - a router lands on the entrypoint its LANE resolves to (public routers move to `public-tls`
 *     with the ACME resolver when the public edge terminates TLS itself);
 *   - a router pointing at a reserved platform host or a host a static route already owns is
 *     DROPPED, with one warning naming it — a bad tenant route can never take the console down;
 *   - priorities are clamped below the static floor (static routers use >= 1000);
 *   - UDP routers are dropped: the lane dataplane has no UDP entrypoint yet.
 *
 * It is pure: the caller loads rows, logs the warnings, and serves the result.
 */

import {
    isReservedHost,
    normalizeHost,
} from '../../../platform-ingress/services/reserved-hosts/reserved-hosts'

import type { LaneTraefikConfig } from '../../../platform-ingress/services/lane-traefik-config/lane-traefik-config'

/** The published name prefix; also guarantees a published name cannot equal a static one. */
export const PUBLISHED_ROUTER_PREFIX = 'pub-'

/** Static platform routers are at or above this; published priorities stay strictly below it. */
export const STATIC_PRIORITY_FLOOR = 1000
export const PUBLISHED_PRIORITY_CEILING = STATIC_PRIORITY_FLOOR - 1

const LANES = ['local', 'private', 'public'] as const
type PublishedLane = (typeof LANES)[number]

/** One active lane row as the merge needs it (the repository row is narrowed to this shape). */
export type PublishedLaneDocument = {
    readonly envKind: string
    readonly lane: string
    readonly hash: string
    readonly document: unknown
    readonly publishedAt: Date | string
}

export type MergePublishedIngressInput = {
    /** The lane config built from the platform's own routes. It is never mutated. */
    readonly base: LaneTraefikConfig
    /** Active documents for the selected environment (see `selectLiveIngressDocuments`). */
    readonly documents: readonly PublishedLaneDocument[]
    /** Entrypoints that exist in the current lane config (`web`, `private`, `public[-tls]`). */
    readonly entrypoints: ReadonlySet<string>
    /** The public edge asks Traefik to obtain certificates. */
    readonly publicAcme: boolean
    readonly tlsResolver: string
    readonly reservedHosts: ReadonlySet<string>
}

export type MergePublishedIngressResult = {
    readonly config: LaneTraefikConfig
    /** One actionable message per dropped router/document; the caller logs them. */
    readonly warnings: readonly string[]
}

type RouterRecord = Record<string, unknown>
type MiddlewareRecord = Record<string, unknown>

type DocumentParts = {
    readonly routers: Record<string, RouterRecord>
    readonly services: Record<string, RouterRecord>
    readonly middlewares: Record<string, MiddlewareRecord>
    /** `http.serversTransports` in the compiler document; `http.serversTransport` in Traefik. */
    readonly serversTransports: Record<string, RouterRecord>
    readonly udpRouters: Record<string, unknown>
}

const isLane = (value: string): value is PublishedLane =>
    (LANES as readonly string[]).includes(value)

function recordOf(value: unknown): Record<string, unknown> | null {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null
}

/** The timestamp of an active row, in milliseconds; an unparsable date sorts last. */
function publishedTime(row: PublishedLaneDocument): number {
    const parsed =
        row.publishedAt instanceof Date
            ? row.publishedAt.getTime()
            : Date.parse(row.publishedAt)
    return Number.isFinite(parsed) ? parsed : Number.NEGATIVE_INFINITY
}

/**
 * Which environment is live?
 *
 * `production` wins when it has any active lane document. Otherwise the environment of the most
 * recently published active document is used. That choice is deliberate: an installation whose
 * operator names its only environment `staging` still serves it, while a production deployment is
 * never shadowed by a later staging publish.
 */
export function selectLiveIngressDocuments(
    documents: readonly PublishedLaneDocument[]
): readonly PublishedLaneDocument[] {
    const production = documents.filter((row) => row.envKind === 'production')
    if (production.length > 0) return onePerLane(production)

    let newest: PublishedLaneDocument | null = null
    for (const row of documents) {
        if (newest === null || publishedTime(row) > publishedTime(newest)) {
            newest = row
        }
    }
    if (newest === null) return []
    return onePerLane(documents.filter((row) => row.envKind === newest.envKind))
}

/** Keep the newest row per lane and order them least-exposed first. */
function onePerLane(
    rows: readonly PublishedLaneDocument[]
): readonly PublishedLaneDocument[] {
    const byLane = new Map<string, PublishedLaneDocument>()
    for (const row of rows) {
        const current = byLane.get(row.lane)
        if (
            current === undefined ||
            publishedTime(row) > publishedTime(current)
        ) {
            byLane.set(row.lane, row)
        }
    }
    return [...byLane.values()].sort(
        (left, right) =>
            laneRank(left.lane) - laneRank(right.lane) ||
            left.lane.localeCompare(right.lane)
    )
}

function laneRank(lane: string): number {
    const index = (LANES as readonly string[]).indexOf(lane)
    return index === -1 ? LANES.length : index
}

function documentParts(document: unknown): DocumentParts | null {
    const root = recordOf(document)
    if (root === null) return null
    const http = recordOf(root.http) ?? {}
    const udp = recordOf(root.udp) ?? {}
    return {
        routers: (recordOf(http.routers) ?? {}) as Record<string, RouterRecord>,
        services: (recordOf(http.services) ?? {}) as Record<
            string,
            RouterRecord
        >,
        middlewares: (recordOf(http.middlewares) ?? {}) as Record<
            string,
            MiddlewareRecord
        >,
        serversTransports: (recordOf(http.serversTransports) ?? {}) as Record<
            string,
            RouterRecord
        >,
        udpRouters: recordOf(udp.routers) ?? {},
    }
}

const HOST_PATTERN = /Host\(\s*`([^`]+)`\s*\)/g

function matched(rule: string, pattern: RegExp): string[] {
    pattern.lastIndex = 0
    const values: string[] = []
    let match: RegExpExecArray | null
    while ((match = pattern.exec(rule)) !== null) {
        const value = match[1]
        if (value !== undefined) values.push(value)
    }
    return values
}

function hostsOf(rule: string): string[] {
    return matched(rule, HOST_PATTERN)
}

const PATH_PREFIX_PATTERN = /PathPrefix\(\s*`([^`]+)`\s*\)/g

/** A rule with no `PathPrefix` claims the whole host. */
function pathsOf(rule: string): string[] {
    return matched(rule, PATH_PREFIX_PATTERN)
}

/** Two path sets overlap when either claims the root, or one prefix contains the other. */
function pathsOverlap(
    left: readonly string[],
    right: readonly string[]
): boolean {
    if (left.length === 0 || right.length === 0) return true
    return left.some((a) =>
        right.some((b) => a.startsWith(b) || b.startsWith(a))
    )
}

function ruleOf(router: unknown): string {
    const record = recordOf(router)
    return typeof record?.rule === 'string' ? record.rule : ''
}

/** Every host a static router names. These hosts stay the platform's, whatever a tenant publishes. */
function staticClaimedHosts(base: LaneTraefikConfig): ReadonlySet<string> {
    const hosts = new Set<string>()
    for (const router of Object.values(base.http.routers)) {
        for (const host of hostsOf(ruleOf(router))) {
            hosts.add(normalizeHost(host))
        }
    }
    return hosts
}

function clampPriority(value: unknown): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) return 1
    const truncated = Math.trunc(value)
    if (truncated < 1) return 1
    return Math.min(truncated, PUBLISHED_PRIORITY_CEILING)
}

/** The entrypoint a published router must land on, or null when the lane is not serving. */
function laneEntrypoint(lane: PublishedLane, publicAcme: boolean): string {
    if (lane === 'local') return 'web'
    if (lane === 'private') return 'private'
    return publicAcme ? 'public-tls' : 'public'
}

function stringsOf(value: unknown): string[] {
    return Array.isArray(value)
        ? value.filter((item): item is string => typeof item === 'string')
        : []
}

/**
 * The service names a router's backend needs, following `weighted.services[].name`.
 *
 * A weighted service is only a pointer: Traefik resolves its members as ordinary
 * services in the same document, so copying the wrapper alone would publish a router
 * with an unresolvable backend (and lose a member's `serversTransport`).
 */
function serviceClosure(
    parts: DocumentParts,
    root: string
): {
    readonly names: readonly string[]
    readonly missing: string | null
    readonly missingTransport: string | null
} {
    const names: string[] = []
    const seen = new Set<string>()
    const stack = [root]
    let missing: string | null = null
    let missingTransport: string | null = null
    while (stack.length > 0) {
        const name = stack.pop()
        if (name === undefined || seen.has(name)) continue
        seen.add(name)
        const service = parts.services[name]
        if (service === undefined) {
            missing ??= name
            continue
        }
        names.push(name)
        const weighted = recordOf(service.weighted)
        for (const member of Array.isArray(weighted?.services)
            ? weighted.services
            : []) {
            const nameOf = recordOf(member)?.name
            if (typeof nameOf === 'string') stack.push(nameOf)
        }
        const loadBalancer = recordOf(service.loadBalancer)
        const transport = loadBalancer?.serversTransport
        if (
            typeof transport === 'string' &&
            parts.serversTransports[transport] === undefined
        ) {
            missingTransport ??= transport
        }
    }
    return { names, missing, missingTransport }
}

/** Copy a service and rewrite the names that belong to the published namespace. */
function publishedService(
    service: RouterRecord,
    rename: ReadonlyMap<string, string>,
    transports: ReadonlySet<string>
): RouterRecord {
    const copy = structuredClone(service)
    const weighted = recordOf(copy.weighted)
    if (weighted !== null && Array.isArray(weighted.services)) {
        weighted.services = (weighted.services as unknown[]).map(
            (member): unknown => {
                const record = recordOf(member)
                const name = record?.name
                return typeof name === 'string' && rename.has(name)
                    ? { ...record, name: rename.get(name) }
                    : member
            }
        )
    }
    const loadBalancer = recordOf(copy.loadBalancer)
    const transport = loadBalancer?.serversTransport
    if (
        loadBalancer !== null &&
        typeof transport === 'string' &&
        transports.has(transport)
    ) {
        loadBalancer.serversTransport = `${PUBLISHED_ROUTER_PREFIX}${transport}`
    }
    return copy
}

/**
 * Fold the published lane documents into the static lane config.
 *
 * A malformed router or document is dropped with a warning; the rest of the document still
 * contributes, and the static configuration is always kept.
 */
export function mergePublishedIngress(
    input: MergePublishedIngressInput
): MergePublishedIngressResult {
    const warnings: string[] = []
    const baseRouters = input.base.http.routers as unknown as Record<
        string,
        RouterRecord
    >
    const baseMiddlewares = (input.base.http.middlewares ?? {}) as Record<
        string,
        MiddlewareRecord
    >
    const routers: Record<string, RouterRecord> = { ...baseRouters }
    const services: Record<string, RouterRecord> = {
        ...(input.base.http.services as unknown as Record<
            string,
            RouterRecord
        >),
    }
    const middlewares: Record<string, MiddlewareRecord> = {
        ...baseMiddlewares,
    }
    const serversTransports: Record<string, RouterRecord> = {
        ...(input.base.http.serversTransport ?? {}),
    }
    const claimedHosts = staticClaimedHosts(input.base)
    // Hosts earlier published routers already serve, with the paths they claim. Two
    // tenants may share a host only on disjoint paths; anything else is a silent
    // shadowing of the first route.
    const publishedClaims: { host: string; paths: string[] }[] = []

    for (const document of input.documents) {
        if (!isLane(document.lane)) {
            warnings.push(
                `Published ingress document for '${document.envKind}' skipped: unknown lane '${document.lane}'.`
            )
            continue
        }
        const lane = document.lane
        const parts = documentParts(document.document)
        if (parts === null) {
            warnings.push(
                `Published ingress document for '${document.envKind}/${lane}' skipped: it is not an object.`
            )
            continue
        }

        const label = `Published router`
        for (const name of Object.keys(parts.udpRouters)) {
            warnings.push(
                `${label} '${name}' (env '${document.envKind}', lane '${lane}') dropped: the lane dataplane has no UDP entrypoint; UDP ingress is unsupported.`
            )
        }

        const entrypoint = laneEntrypoint(lane, input.publicAcme)
        if (!input.entrypoints.has(entrypoint)) {
            // The lane itself is off: every router in this document is unreachable by design.
            // One warning per document is enough here; the per-router reason would be identical.
            for (const name of Object.keys(parts.routers)) {
                warnings.push(
                    `${label} '${name}' (env '${document.envKind}', lane '${lane}') dropped: entrypoint '${entrypoint}' is not enabled in the current lanes.`
                )
            }
            continue
        }

        for (const [name, rawRouter] of Object.entries(parts.routers)) {
            const router = recordOf(rawRouter)
            if (router === null) {
                warnings.push(
                    `${label} '${name}' (env '${document.envKind}', lane '${lane}') dropped: the router is not an object.`
                )
                continue
            }
            const rule = router.rule
            if (typeof rule !== 'string' || rule.trim() === '') {
                warnings.push(
                    `${label} '${name}' (env '${document.envKind}', lane '${lane}') dropped: it has no rule.`
                )
                continue
            }
            const hosts = hostsOf(rule)
            if (hosts.length === 0) {
                warnings.push(
                    `${label} '${name}' (env '${document.envKind}', lane '${lane}') dropped: the rule names no Host().`
                )
                continue
            }

            const reserved = hosts.find((host) =>
                isReservedHost(host, input.reservedHosts)
            )
            if (reserved !== undefined) {
                warnings.push(
                    `${label} '${name}' (env '${document.envKind}', lane '${lane}') dropped: Host '${reserved}' is reserved by the platform (NET-006).`
                )
                continue
            }
            const claimed = hosts.find((host) =>
                claimedHosts.has(normalizeHost(host))
            )
            if (claimed !== undefined) {
                warnings.push(
                    `${label} '${name}' (env '${document.envKind}', lane '${lane}') dropped: Host '${claimed}' is already claimed by a static platform route; the static route wins.`
                )
                continue
            }
            const paths = pathsOf(rule)
            const shadowed = hosts.find((host) =>
                publishedClaims.some(
                    (claim) =>
                        claim.host === normalizeHost(host) &&
                        pathsOverlap(claim.paths, paths)
                )
            )
            if (shadowed !== undefined) {
                warnings.push(
                    `${label} '${name}' (env '${document.envKind}', lane '${lane}') dropped: Host '${shadowed}' and path are already served by an earlier published route.`
                )
                continue
            }

            const routerName = `${PUBLISHED_ROUTER_PREFIX}${name}`
            if (routers[routerName] !== undefined) {
                warnings.push(
                    `${label} '${name}' (env '${document.envKind}', lane '${lane}') dropped: '${routerName}' already exists in the static configuration.`
                )
                continue
            }

            const rawServiceName = router.service
            const serviceName =
                typeof rawServiceName === 'string' ? rawServiceName : ''
            const closure = serviceClosure(parts, serviceName)
            if (closure.missing !== null) {
                warnings.push(
                    `${label} '${name}' (env '${document.envKind}', lane '${lane}') dropped: service '${closure.missing === '' ? '<none>' : closure.missing}' is missing from the document.`
                )
                continue
            }
            if (closure.missingTransport !== null) {
                warnings.push(
                    `${label} '${name}' (env '${document.envKind}', lane '${lane}') dropped: serversTransport '${closure.missingTransport}' is defined by no document.`
                )
                continue
            }

            const middlewareNames = stringsOf(router.middlewares)
            const missing = middlewareNames.find(
                (middleware) => parts.middlewares[middleware] === undefined
            )
            if (missing !== undefined) {
                warnings.push(
                    `${label} '${name}' (env '${document.envKind}', lane '${lane}') dropped: middleware '${missing}' is missing from the document.`
                )
                continue
            }

            const publishedMiddlewareNames = middlewareNames.map(
                (middleware) => `${PUBLISHED_ROUTER_PREFIX}${middleware}`
            )
            const rename = new Map(
                closure.names.map((service) => [
                    service,
                    `${PUBLISHED_ROUTER_PREFIX}${service}`,
                ])
            )
            // Every transport the closure names must land in `http.serversTransport`,
            // under the same rewritten name the service references.
            const usedTransports = new Set<string>()
            for (const service of closure.names) {
                const loadBalancer = recordOf(
                    parts.services[service]?.loadBalancer
                )
                const transport = loadBalancer?.serversTransport
                if (typeof transport === 'string') {
                    usedTransports.add(transport)
                    const definition = parts.serversTransports[transport]
                    if (definition !== undefined) {
                        serversTransports[
                            `${PUBLISHED_ROUTER_PREFIX}${transport}`
                        ] = definition
                    }
                }
            }
            for (const service of closure.names) {
                const definition = parts.services[service]
                if (definition === undefined) continue
                services[`${PUBLISHED_ROUTER_PREFIX}${service}`] =
                    publishedService(definition, rename, usedTransports)
            }
            routers[routerName] = {
                rule,
                service: `${PUBLISHED_ROUTER_PREFIX}${serviceName}`,
                entryPoints: [entrypoint],
                // Static platform routers use >= 1000, so a published route can never outrank them.
                priority: clampPriority(router.priority),
                ...(publishedMiddlewareNames.length === 0
                    ? {}
                    : { middlewares: publishedMiddlewareNames }),
                ...(lane === 'public' && input.publicAcme
                    ? { tls: { certResolver: input.tlsResolver } }
                    : {}),
            }
            for (const host of hosts) {
                publishedClaims.push({
                    host: normalizeHost(host),
                    paths,
                })
            }
            for (const middleware of middlewareNames) {
                const definition = parts.middlewares[middleware]
                if (definition !== undefined) {
                    middlewares[`${PUBLISHED_ROUTER_PREFIX}${middleware}`] =
                        definition
                }
            }
        }
    }

    // The builder's public router/service types are narrower than the values a published
    // document may legally carry through Traefik; the shape is validated above, router by router.
    const config = {
        http: {
            routers,
            services,
            ...(Object.keys(middlewares).length === 0 ? {} : { middlewares }),
            ...(Object.keys(serversTransports).length === 0
                ? {}
                : { serversTransport: serversTransports }),
        },
    } as unknown as LaneTraefikConfig
    return { config, warnings }
}
