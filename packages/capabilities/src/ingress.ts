import {
    isServiceMiddleware,
    mergeMiddlewareConfig,
    renderMiddleware,
    renderServiceTransport,
    serviceTransportName,
    validateMiddleware,
} from './middleware'

import type { MiddlewareIssue, MiddlewareKindId } from './middleware'

/**
 * Routes + chains + definitions → one Traefik dynamic document (`22c` §4).
 *
 * Pure: the fleet tier loads rows and passes them in. A definition or entry that does not validate
 * refuses its route instead of publishing a half-configured middleware — deny by default, with the
 * reason named so the operator can fix it.
 */

export type MiddlewareDefinitionView = {
    readonly id: string
    readonly name: string
    readonly kind: MiddlewareKindId
    readonly config: Record<string, unknown>
    readonly enabled: boolean
}

export type ChainEntryView = {
    readonly definitionId: string
    readonly position: number
    readonly overrides?: Record<string, unknown>
    readonly enabled: boolean
}

export type ChainView = {
    readonly id: string
    readonly name: string
    readonly enabled: boolean
    readonly entries: readonly ChainEntryView[]
}

export type RouteView = {
    readonly name: string
    /** The backend: its DNS name on the overlay and the container port. */
    readonly serviceName?: string
    readonly port?: number
    /**
     * An origin outside the overlay (an ExternalName Service such as a CDN): one full http(s) URL.
     * Exclusive with `serviceName`/`port` and `split`; the compiler emits it as a loadBalancer URL.
     */
    readonly external?: { readonly url: string }
    /** `udp` routes render into the document's `udp` section; absent means `http`. */
    readonly protocol?: 'http' | 'udp'
    readonly hosts: readonly string[]
    readonly pathPrefix?: string | null
    /** HTTP methods this route accepts; empty/absent = every method. */
    readonly methods?: readonly string[]
    /** Exact request headers this route requires. */
    readonly headers?: Readonly<Record<string, string>>
    readonly priority?: number | null
    readonly tls: 'inherit' | 'acme' | 'edge' | 'none'
    readonly chains: readonly string[]
    readonly enabled: boolean
    /** Two or more weighted backends; the sum of weights must be 100. */
    readonly split?: readonly {
        readonly serviceName: string
        readonly port: number
        readonly weight: number
    }[]
}

export type CompileInput = {
    readonly lane: string
    readonly routes: readonly RouteView[]
    readonly chains: readonly ChainView[]
    readonly definitions: readonly MiddlewareDefinitionView[]
    readonly edgeEntrypoints?: {
        readonly web: string
        readonly websecure: string
        /** The UDP entrypoint; defaults to `udp`. */
        readonly udp?: string
    }
}

export type CompileError = {
    readonly route: string
    readonly code:
        | 'unknown-chain'
        | 'unknown-definition'
        | 'invalid-middleware'
        | 'disabled-chain'
        | 'disabled-definition'
        | 'no-hosts'
        | 'bad-split'
        | 'udp-unsupported-matcher'
        | 'external-conflict'
        | 'invalid-external-url'
        | 'missing-target'
        | 'unsafe-matcher'
    readonly message: string
    readonly issues?: readonly MiddlewareIssue[]
}

export type IngressDocument = {
    readonly http: {
        readonly routers: Record<string, Record<string, unknown>>
        readonly services: Record<string, Record<string, unknown>>
        readonly middlewares: Record<string, Record<string, unknown>>
        /**
         * Service-level policies (`timeout`), keyed by `serviceTransportName(route)`.
         * Traefik has no timeout middleware: the object lives under
         * `http.serversTransport` and the route's load balancer references it.
         */
        readonly serversTransports: Record<string, Record<string, unknown>>
    }
    /** UDP routers and services; always present, empty when no UDP route is enabled. */
    readonly udp: {
        readonly routers: Record<string, Record<string, unknown>>
        readonly services: Record<string, Record<string, unknown>>
    }
}

export type CompileResult = {
    readonly document: IngressDocument
    readonly errors: readonly CompileError[]
}

/**
 * The lanes a published document can be compiled for, least exposed first.
 *
 * This is deliberately a fixed list rather than the live lane settings: the fleet tier compiles
 * into all three documents and the edge decides which ones it serves (a paused or disabled lane
 * simply drops its document at merge time). That keeps the compiler pure and the fleet tier free
 * of ACME/edge state.
 */
export const INGRESS_PUBLISH_LANES = ['local', 'private', 'public'] as const
export type IngressPublishLane = (typeof INGRESS_PUBLISH_LANES)[number]

/**
 * The platform entrypoint that serves each lane. `local` keeps Traefik's traditional `web` name
 * because the setup handover and docker-label routers were written against it; the lane is still
 * `local`, only the listener is named for the convention.
 */
export const INGRESS_LANE_ENTRYPOINTS: Readonly<
    Record<IngressPublishLane, string>
> = {
    local: 'web',
    private: 'private',
    public: 'public',
}

/**
 * The lanes a route of `visibility` is published on: `private` stays off the public lane,
 * `public` is visible everywhere. The edge's lane state can remove a lane afterwards; it can
 * never add one the visibility does not allow.
 */
export function publishLanesForVisibility(
    visibility: 'private' | 'public'
): readonly IngressPublishLane[] {
    return visibility === 'public'
        ? INGRESS_PUBLISH_LANES
        : (['local', 'private'] as const)
}

const nameFor = (name: string, lane: string) => `${name}-${lane}`

/** A URL Traefik can forward to: an absolute http(s) URL with a host. */
export function isHttpUrl(value: string): boolean {
    if (!/^https?:\/\//i.test(value)) return false
    try {
        const url = new URL(value)
        return url.host !== ''
    } catch {
        return false
    }
}

/** A hostname that cannot escape the `Host(`…`)` matcher. */
const SAFE_HOST = /^[A-Za-z0-9](?:[A-Za-z0-9.-]{0,252})$/
/** An HTTP header name: RFC token characters only; no backtick, space or parenthesis. */
const SAFE_HEADER_NAME = /^[A-Za-z0-9!#$%&'*+.^_|~-]+$/
/** A header value interpolated into a backtick string: no backtick, CR or LF. */
const unsafeHeaderValue = (value: string): boolean =>
    value.includes('`') || /[\r\n]/.test(value)

/** `Host(a) || Host(b)` joined with the route's path, method and header matchers. */
export function routerRule(route: RouteView): string | null {
    if (route.hosts.length === 0) return null
    const hosts = route.hosts.map((host) => `Host(\`${host}\`)`).join(' || ')
    const parts: string[] = []
    if (route.pathPrefix !== null && route.pathPrefix !== undefined) {
        parts.push(`PathPrefix(\`${route.pathPrefix}\`)`)
    }
    if ((route.methods?.length ?? 0) > 0) {
        parts.push(
            `(${(route.methods ?? [])
                .map((method) => `Method(\`${method}\`)`)
                .join(' || ')})`
        )
    }
    for (const [name, value] of Object.entries(route.headers ?? {})) {
        parts.push(`Headers(\`${name}\`, \`${value}\`)`)
    }
    return parts.length === 0 ? hosts : `(${hosts}) && ${parts.join(' && ')}`
}

/**
 * One route's middleware chain, in position order. A definition named twice keeps its FIRST
 * position (a chain is a set of definitions, not a list with duplicates).
 */
function middlewareChain(
    route: RouteView,
    input: CompileInput,
    errors: CompileError[]
): {
    readonly chain: readonly {
        readonly definition: MiddlewareDefinitionView
        readonly entry: ChainEntryView
    }[]
    readonly problems: boolean
} {
    const definitions = new Map(
        input.definitions.map((entry) => [entry.id, entry])
    )
    const valid = new Map<string, ChainEntryView>()
    let problems = false

    for (const chainId of route.chains) {
        const chain = input.chains.find((entry) => entry.id === chainId)
        if (chain === undefined) {
            errors.push({
                route: route.name,
                code: 'unknown-chain',
                message: `Chain '${chainId}' does not exist.`,
            })
            problems = true
            continue
        }
        if (!chain.enabled) {
            errors.push({
                route: route.name,
                code: 'disabled-chain',
                message: `Chain '${chain.name}' is disabled.`,
            })
            problems = true
            continue
        }
        for (const entry of [...chain.entries].sort(
            (left, right) => left.position - right.position
        )) {
            if (!entry.enabled) continue
            if (!valid.has(entry.definitionId)) {
                valid.set(entry.definitionId, entry)
            }
        }
    }

    const chain: {
        definition: MiddlewareDefinitionView
        entry: ChainEntryView
    }[] = []
    for (const [definitionId, entry] of valid) {
        const definition = definitions.get(definitionId)
        if (definition === undefined) {
            errors.push({
                route: route.name,
                code: 'unknown-definition',
                message: `Middleware definition '${definitionId}' does not exist.`,
            })
            problems = true
            continue
        }
        if (!definition.enabled) {
            errors.push({
                route: route.name,
                code: 'disabled-definition',
                message: `Middleware '${definition.name}' is disabled.`,
            })
            problems = true
            continue
        }
        const config = mergeMiddlewareConfig(
            definition.config,
            entry.overrides ?? {}
        )
        const issues = validateMiddleware(definition.kind, config)
        if (issues.length > 0) {
            errors.push({
                route: route.name,
                code: 'invalid-middleware',
                message: `Middleware '${definition.name}' is invalid.`,
                issues,
            })
            problems = true
            continue
        }
        chain.push({ definition, entry: { ...entry, overrides: config } })
    }

    return { chain, problems }
}

/**
 * A UDP router matches on the entrypoint alone: it has no rule, so any HTTP matcher on it would
 * be silently dropped. Refuse it instead, naming every offending field in one error.
 */
function udpUnsupportedMatchers(route: RouteView): string[] {
    const problems: string[] = []
    if (route.pathPrefix !== null && route.pathPrefix !== undefined) {
        problems.push('a pathPrefix')
    }
    if ((route.methods?.length ?? 0) > 0) problems.push('methods')
    if (Object.keys(route.headers ?? {}).length > 0) problems.push('headers')
    if (route.chains.length > 0) problems.push('chains')
    if (route.tls !== 'none') problems.push("tls other than 'none'")
    return problems
}

export function compileIngress(input: CompileInput): CompileResult {
    const routers: Record<string, Record<string, unknown>> = {}
    const services: Record<string, Record<string, unknown>> = {}
    const middlewares: Record<string, Record<string, unknown>> = {}
    const serversTransports: Record<string, Record<string, unknown>> = {}
    const udpRouters: Record<string, Record<string, unknown>> = {}
    const udpServices: Record<string, Record<string, unknown>> = {}
    const errors: CompileError[] = []
    const entrypoints = input.edgeEntrypoints ?? {
        web: 'web',
        websecure: 'websecure',
    }
    const udpEntrypoint = input.edgeEntrypoints?.udp ?? 'udp'

    for (const route of input.routes) {
        if (!route.enabled) continue

        if ((route.protocol ?? 'http') === 'udp') {
            if (route.external !== undefined) {
                errors.push({
                    route: route.name,
                    code: 'external-conflict',
                    message: 'A UDP route cannot target an external URL.',
                })
                continue
            }
            const problems = udpUnsupportedMatchers(route)
            if (problems.length > 0) {
                errors.push({
                    route: route.name,
                    code: 'udp-unsupported-matcher',
                    message: `A UDP route cannot set ${problems.join(', ')}.`,
                })
                continue
            }
            const serviceName = nameFor(route.name, input.lane)
            udpServices[serviceName] = {
                loadBalancer: {
                    servers: [
                        {
                            address: `${String(route.serviceName)}:${String(route.port)}`,
                        },
                    ],
                },
            }
            udpRouters[nameFor(route.name, input.lane)] = {
                service: serviceName,
                entryPoints: [udpEntrypoint],
            }
            continue
        }

        // A host or header is interpolated into Traefik's backtick matcher. Refuse a
        // value that could close it and append a catch-all matcher; the merge must not
        // be the only line of defence against a crafted published route.
        const unsafeHost = route.hosts.find((host) => !SAFE_HOST.test(host))
        const unsafeHeader = Object.entries(route.headers ?? {}).find(
            ([name, value]) =>
                !SAFE_HEADER_NAME.test(name) || unsafeHeaderValue(value)
        )
        if (unsafeHost !== undefined || unsafeHeader !== undefined) {
            errors.push({
                route: route.name,
                code: 'unsafe-matcher',
                message:
                    unsafeHost !== undefined
                        ? `Host '${unsafeHost}' contains characters that cannot be embedded in a Traefik matcher.`
                        : `Header '${unsafeHeader?.[0] ?? ''}' contains characters that cannot be embedded in a Traefik matcher.`,
            })
            continue
        }
        const rule = routerRule(route)
        if (rule === null) {
            errors.push({
                route: route.name,
                code: 'no-hosts',
                message: 'A route needs at least one host.',
            })
            continue
        }

        const { chain, problems } = middlewareChain(route, input, errors)
        if (problems) continue

        // A chain can carry both `http.middlewares` and service-level policies. The timeout
        // kind is a `http.serversTransport` object: rendering it as a middleware would publish
        // a reference to something Traefik never receives. Keep them apart here.
        const chainMiddlewares = chain.filter(
            ({ definition }) => !isServiceMiddleware(definition.kind)
        )
        const chainServicePolicies = chain.filter(({ definition }) =>
            isServiceMiddleware(definition.kind)
        )
        const middlewareNames = chainMiddlewares.map(
            ({ definition, entry }) => {
                const name = nameFor(definition.name, input.lane)
                const rendered = renderMiddleware(
                    definition.kind,
                    mergeMiddlewareConfig(
                        definition.config,
                        entry.overrides ?? {}
                    )
                )
                if (rendered !== null) middlewares[name] = rendered
                return name
            }
        )

        // One service policy wins (first by chain position): merging two timeout configs
        // would invent semantics the operator never wrote.
        const transport = chainServicePolicies
            .map(({ definition, entry }) =>
                renderServiceTransport(
                    definition.kind,
                    mergeMiddlewareConfig(
                        definition.config,
                        entry.overrides ?? {}
                    )
                )
            )
            .find((rendered) => rendered !== null)
        const transportName =
            transport == null ? null : serviceTransportName(route.name)
        if (transportName !== null && transport != null) {
            serversTransports[transportName] = transport
        }

        const serviceName = nameFor(route.name, input.lane)
        const hasTargets = (route.split?.length ?? 0) > 0
        const hasSplit = (route.split?.length ?? 0) >= 2
        if (route.external !== undefined) {
            if (route.serviceName !== undefined || route.port !== undefined) {
                errors.push({
                    route: route.name,
                    code: 'external-conflict',
                    message:
                        'An external route cannot also name a service and port.',
                })
                continue
            }
            if (hasTargets) {
                errors.push({
                    route: route.name,
                    code: 'external-conflict',
                    message: 'An external route cannot also set a split.',
                })
                continue
            }
            if (!isHttpUrl(route.external.url)) {
                errors.push({
                    route: route.name,
                    code: 'invalid-external-url',
                    message: `External origin '${route.external.url}' is not an http(s) URL.`,
                })
                continue
            }
            services[serviceName] = {
                loadBalancer: { servers: [{ url: route.external.url }] },
            }
        } else if (hasSplit) {
            const total = (route.split ?? []).reduce(
                (sum, backend) => sum + backend.weight,
                0
            )
            if (total !== 100) {
                errors.push({
                    route: route.name,
                    code: 'bad-split',
                    message: `Weights must add up to 100 (they add up to ${String(total)}).`,
                })
                continue
            }
            // A Traefik weighted service only points at other services by name. Emit the
            // member load-balancer services ALWAYS: the old inline `{name, port}` shape is
            // not a service Traefik can resolve, and the merge would drop the router.
            services[serviceName] = {
                weighted: {
                    services: (route.split ?? []).map((backend, index) => ({
                        name: `${serviceName}-${String(index)}`,
                        weight: backend.weight,
                    })),
                },
            }
            for (const [index, backend] of (route.split ?? []).entries()) {
                services[`${serviceName}-${String(index)}`] = {
                    loadBalancer: {
                        servers: [
                            {
                                url: `http://${backend.serviceName}:${String(backend.port)}`,
                            },
                        ],
                        ...(transportName === null
                            ? {}
                            : { serversTransport: transportName }),
                    },
                }
            }
        } else {
            if (route.serviceName === undefined || route.port === undefined) {
                errors.push({
                    route: route.name,
                    code: 'missing-target',
                    message:
                        'A route needs a service and port, or an external URL.',
                })
                continue
            }
            services[serviceName] = {
                loadBalancer: {
                    servers: [
                        {
                            url: `http://${route.serviceName}:${String(route.port)}`,
                        },
                    ],
                    ...(transportName === null
                        ? {}
                        : { serversTransport: transportName }),
                },
            }
        }

        // External origins and single backends: attach the service policy to the load balancer.
        if (
            transportName !== null &&
            route.external !== undefined
        ) {
            const service = services[serviceName] as
                | { loadBalancer?: Record<string, unknown> }
                | undefined
            if (service?.loadBalancer !== undefined) {
                service.loadBalancer.serversTransport = transportName
            }
        }

        const secure = route.tls === 'acme' || route.tls === 'edge'
        routers[nameFor(route.name, input.lane)] = {
            rule,
            service: serviceName,
            ...(middlewareNames.length > 0
                ? { middlewares: middlewareNames }
                : {}),
            ...(route.priority === null || route.priority === undefined
                ? {}
                : { priority: route.priority }),
            entryPoints: [secure ? entrypoints.websecure : entrypoints.web],
            ...(secure ? { tls: {} } : {}),
        }
    }

    return {
        document: {
            http: { routers, services, middlewares, serversTransports },
            udp: { routers: udpRouters, services: udpServices },
        },
        errors,
    }
}
