import {
    mergeMiddlewareConfig,
    renderMiddleware,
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
    readonly message: string
    readonly issues?: readonly MiddlewareIssue[]
}

export type IngressDocument = {
    readonly http: {
        readonly routers: Record<string, Record<string, unknown>>
        readonly services: Record<string, Record<string, unknown>>
        readonly middlewares: Record<string, Record<string, unknown>>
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

        const middlewareNames = chain.map(({ definition, entry }) => {
            const name = nameFor(definition.name, input.lane)
            const rendered = renderMiddleware(
                definition.kind,
                mergeMiddlewareConfig(definition.config, entry.overrides ?? {})
            )
            if (rendered !== null) middlewares[name] = rendered
            return name
        })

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
            services[serviceName] = {
                weighted: {
                    services: (route.split ?? []).map((backend) => ({
                        name: backend.serviceName,
                        port: backend.port,
                        weight: backend.weight,
                    })),
                },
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
                },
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
            http: { routers, services, middlewares },
            udp: { routers: udpRouters, services: udpServices },
        },
        errors,
    }
}
