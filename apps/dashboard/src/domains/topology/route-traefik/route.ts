import { globMatch } from '../detect-match/glob'

import type {
    Entrypoint,
    Hop,
    LbAlgorithm,
    LbTarget,
    LoadBalancerDecl,
    MiddlewareDecl,
    RouterDecl,
    ServiceTopology,
    Trace,
    TraceRequest,
} from '../core/types'

/**
 * Follow one request through the project's routing, the way a cloud console's "connectivity
 * test" does: client, DNS, entrypoint, TLS, the router that wins, each middleware in order, the
 * load balancer's pick, the service and the replica. At every step it says WHAT happened and
 * WHY, and when the request stops (a 404 because no router matched, a 503 because every replica
 * is down) the last hop says so.
 *
 * It is a simulation of the declared configuration, not a live probe: it never opens a socket.
 * That is the point: you can ask "what would happen if…" before changing anything.
 */

export interface RoutingContext {
    entrypoints: readonly Entrypoint[]
    routers: readonly RouterDecl[]
    middlewares: readonly MiddlewareDecl[]
    loadBalancers: readonly LoadBalancerDecl[]
    services: readonly ServiceTopology[]
}

export interface TraceOptions {
    /** Which turn the round robin is on. Changing it shows how traffic spreads. */
    sequence?: number
    /** Open connections per replica key (`serviceId#index`), for least-connections. */
    connections?: Record<string, number>
}

export interface ParsedUrl {
    scheme: 'http' | 'https'
    host: string
    port: number
    path: string
}

export function parseRequestUrl(raw: string): ParsedUrl | null {
    const value = /^[a-z]+:\/\//i.test(raw) ? raw : `https://${raw}`
    try {
        const url = new URL(value)
        if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
        const scheme = url.protocol === 'https:' ? 'https' : 'http'
        return {
            scheme,
            host: url.hostname.toLowerCase(),
            port:
                url.port === ''
                    ? scheme === 'https'
                        ? 443
                        : 80
                    : Number(url.port),
            path: `${url.pathname}${url.search}`,
        }
    } catch {
        return null
    }
}

// ── matching ─────────────────────────────────────────────────────────────────

/** Exact host, or a `*.example.com` wildcard that covers exactly the subdomains. */
export function hostMatches(pattern: string, host: string): boolean {
    return globMatch(pattern.toLowerCase(), host.toLowerCase())
}

export function pathMatches(prefix: string | null, path: string): boolean {
    if (prefix === null || prefix === '' || prefix === '/') return true
    const clean = path.split('?')[0] ?? path
    return (
        clean === prefix ||
        clean.startsWith(prefix.endsWith('/') ? prefix : `${prefix}/`)
    )
}

export interface RouterVerdict {
    matched: boolean
    reason: string
}

export function routerMatches(
    router: RouterDecl,
    request: TraceRequest,
    parsed: ParsedUrl,
    entrypointId: string
): RouterVerdict {
    if (!router.enabled)
        return { matched: false, reason: 'The router is disabled.' }
    if (
        router.entrypoints.length > 0 &&
        !router.entrypoints.includes(entrypointId)
    ) {
        return {
            matched: false,
            reason: 'It listens on a different entrypoint.',
        }
    }
    if (
        router.hosts.length > 0 &&
        !router.hosts.some((pattern) => hostMatches(pattern, parsed.host))
    ) {
        return {
            matched: false,
            reason: `The host ${parsed.host} is not one of ${router.hosts.join(', ')}.`,
        }
    }
    if (!pathMatches(router.pathPrefix, parsed.path)) {
        return {
            matched: false,
            reason: `The path does not start with ${router.pathPrefix ?? ''}.`,
        }
    }
    if (
        router.methods.length > 0 &&
        !router.methods.includes(request.method.toUpperCase())
    ) {
        return {
            matched: false,
            reason: `The method ${request.method.toUpperCase()} is not ${router.methods.join(' or ')}.`,
        }
    }
    for (const [key, value] of Object.entries(router.headers)) {
        const actual = headerOf(request.headers, key)
        if (actual !== value)
            return {
                matched: false,
                reason: `The header ${key} is not ${value}.`,
            }
    }
    return { matched: true, reason: 'Every condition matches.' }
}

/** Traefik's default: the longer the rule, the more specific; an explicit priority overrides it. */
export function routerWeight(router: RouterDecl): number {
    if (router.priority !== null) return router.priority
    const hostLength = router.hosts.reduce(
        (total, host) => total + host.length,
        0
    )
    return (
        hostLength +
        (router.pathPrefix?.length ?? 0) +
        router.methods.length +
        Object.keys(router.headers).length
    )
}

export function headerOf(
    headers: Record<string, string>,
    name: string
): string | undefined {
    const wanted = name.toLowerCase()
    for (const [key, value] of Object.entries(headers)) {
        if (key.toLowerCase() === wanted) return value
    }
    return undefined
}

// ── addresses ────────────────────────────────────────────────────────────────

function ipv4ToInt(ip: string): number | null {
    const parts = ip.split('.')
    if (parts.length !== 4) return null
    let value = 0
    for (const part of parts) {
        const number = Number(part)
        if (!Number.isInteger(number) || number < 0 || number > 255) return null
        value = value * 256 + number
    }
    return value
}

/** IPv4 only: `10.0.0.0/8`, or a single address. */
export function cidrContains(cidr: string, ip: string): boolean {
    const [base = '', bitsText] = cidr.trim().split('/')
    const baseInt = ipv4ToInt(base)
    const ipInt = ipv4ToInt(ip.trim())
    if (baseInt === null || ipInt === null) return false
    const bits = bitsText === undefined ? 32 : Number(bitsText)
    if (!Number.isInteger(bits) || bits < 0 || bits > 32) return false
    if (bits === 0) return true
    const block = 2 ** (32 - bits)
    return Math.floor(baseInt / block) === Math.floor(ipInt / block)
}

export function isValidCidr(cidr: string): boolean {
    const [base = '', bitsText] = cidr.trim().split('/')
    if (ipv4ToInt(base) === null) return false
    if (bitsText === undefined) return true
    const bits = Number(bitsText)
    return Number.isInteger(bits) && bits >= 0 && bits <= 32
}

// ── balancing ────────────────────────────────────────────────────────────────

export function hashString(text: string): number {
    let hash = 0x811c9dc5
    for (let index = 0; index < text.length; index += 1) {
        hash ^= text.charCodeAt(index)
        hash = Math.imul(hash, 0x01000193)
    }
    return hash >>> 0
}

/** A bucket in [0, size) from the hash's high bits: the low bits of FNV-1a correlate on similar input. */
function bucket(text: string, size: number): number {
    return Math.floor((hashString(text) / 0x1_0000_0000) * size)
}

export interface Candidate {
    key: string
    serviceId: string
    replica: number
    weight: number
}

/** Which candidate the algorithm picks for this request. Pure and deterministic. */
export function pickCandidate(
    algorithm: LbAlgorithm,
    candidates: readonly Candidate[],
    request: Pick<TraceRequest, 'clientIp'>,
    options: TraceOptions = {}
): Candidate | null {
    if (candidates.length === 0) return null
    const sequence = options.sequence ?? 0
    switch (algorithm) {
        case 'round_robin':
            return candidates[sequence % candidates.length] ?? null
        case 'least_conn': {
            let best: Candidate | null = null
            let bestLoad = Infinity
            // Start the scan at a rotating offset so equal loads spread instead of piling on the first.
            for (let step = 0; step < candidates.length; step += 1) {
                const candidate =
                    candidates[(sequence + step) % candidates.length]
                if (!candidate) continue
                const load = options.connections?.[candidate.key] ?? 0
                if (load < bestLoad) {
                    best = candidate
                    bestLoad = load
                }
            }
            return best
        }
        case 'ip_hash':
            return (
                candidates[bucket(request.clientIp, candidates.length)] ?? null
            )
        case 'weighted': {
            const total = candidates.reduce(
                (sum, candidate) => sum + Math.max(0, candidate.weight),
                0
            )
            if (total <= 0) return candidates[0] ?? null
            const point = bucket(
                `${request.clientIp}:${String(sequence)}`,
                total
            )
            let running = 0
            for (const candidate of candidates) {
                running += Math.max(0, candidate.weight)
                if (point < running) return candidate
            }
            return candidates[candidates.length - 1] ?? null
        }
        case 'random':
            return (
                candidates[
                    bucket(
                        `${request.clientIp}:${String(sequence)}:r`,
                        candidates.length
                    )
                ] ?? null
            )
    }
}

/** Expand LB targets into one candidate per HEALTHY replica; a target's weight is split across its replicas. */
export function candidatesFor(
    targets: readonly LbTarget[],
    services: readonly ServiceTopology[]
): { candidates: Candidate[]; down: string[] } {
    const candidates: Candidate[] = []
    const down: string[] = []
    for (const target of targets) {
        const service = services.find(
            (entry) => entry.serviceId === target.serviceId
        )
        if (!service?.ports.some((port) => port.id === target.portId)) {
            down.push(service?.name ?? target.serviceId)
            continue
        }
        if (service.healthyReplicas <= 0) {
            down.push(service.name)
            continue
        }
        for (let replica = 0; replica < service.healthyReplicas; replica += 1) {
            candidates.push({
                key: `${service.serviceId}#${String(replica)}`,
                serviceId: service.serviceId,
                replica,
                weight: target.weight / service.healthyReplicas,
            })
        }
    }
    return { candidates, down }
}

// ── the trace ────────────────────────────────────────────────────────────────

function fail(trace: Trace, hop: Hop, status: number, reason: string): Trace {
    return {
        ...trace,
        hops: [...trace.hops, { ...hop, ok: false }],
        outcome: { status, reason },
    }
}

export function traceRequest(
    request: TraceRequest,
    context: RoutingContext,
    options: TraceOptions = {}
): Trace {
    const empty: Trace = {
        hops: [],
        outcome: { status: 0, reason: '' },
        considered: [],
    }
    const parsed = parseRequestUrl(request.url)
    if (!parsed) {
        return fail(
            empty,
            {
                kind: 'client',
                label: 'Client',
                detail: `“${request.url}” is not a valid URL.`,
                ok: false,
            },
            400,
            'The address could not be read as a URL.'
        )
    }

    let trace: Trace = {
        ...empty,
        hops: [
            {
                kind: 'client',
                label: `${request.method.toUpperCase()} ${parsed.scheme}://${parsed.host}${parsed.path}`,
                detail: `From ${request.clientIp}.`,
                ok: true,
            },
            {
                kind: 'dns',
                label: parsed.host,
                detail: 'Resolves to this node’s public address.',
                ok: true,
            },
        ],
    }

    // Entrypoint: the one whose port and protocol fit the URL.
    const entrypoint =
        context.entrypoints.find(
            (entry) =>
                entry.port === parsed.port &&
                (entry.protocol === parsed.scheme || entry.protocol === 'tcp')
        ) ??
        context.entrypoints.find((entry) => entry.protocol === parsed.scheme)
    if (!entrypoint) {
        return fail(
            trace,
            {
                kind: 'entrypoint',
                label: `Port ${String(parsed.port)}`,
                detail: `No entrypoint accepts ${parsed.scheme} on port ${String(parsed.port)}.`,
                ok: false,
            },
            502,
            `Nothing listens on port ${String(parsed.port)} for ${parsed.scheme}.`
        )
    }
    trace = {
        ...trace,
        hops: [
            ...trace.hops,
            {
                kind: 'entrypoint',
                label: entrypoint.name,
                detail: `Port ${String(entrypoint.port)}, ${entrypoint.protocol}.`,
                ok: true,
            },
            ...(entrypoint.tls
                ? [
                      {
                          kind: 'tls' as const,
                          label: 'TLS termination',
                          detail: `The certificate for ${parsed.host} is presented and the connection is decrypted.`,
                          ok: true,
                      },
                  ]
                : []),
        ],
    }

    // Routers: judge all, then pick the strongest match.
    const verdicts = context.routers.map((router) => ({
        router,
        verdict: routerMatches(router, request, parsed, entrypoint.id),
    }))
    trace = {
        ...trace,
        considered: verdicts.map((entry) => ({
            routerId: entry.router.id,
            name: entry.router.name,
            matched: entry.verdict.matched,
            reason: entry.verdict.reason,
        })),
    }
    const winners = verdicts
        .filter((entry) => entry.verdict.matched)
        .sort(
            (a, b) =>
                routerWeight(b.router) - routerWeight(a.router) ||
                a.router.name.localeCompare(b.router.name)
        )
    const winner = winners[0]?.router
    if (!winner) {
        return fail(
            trace,
            {
                kind: 'router',
                label: 'No router',
                detail: 'No router accepts this host, path and method.',
                ok: false,
            },
            404,
            'No router matches, so the edge answers 404.'
        )
    }
    trace = {
        ...trace,
        hops: [
            ...trace.hops,
            {
                kind: 'router',
                label: winner.name,
                detail:
                    winners.length > 1
                        ? `Won over ${String(winners.length - 1)} other matching router${winners.length === 2 ? '' : 's'} by ${winner.priority === null ? 'specificity' : 'priority'}.`
                        : 'The only router that matches.',
                ok: true,
            },
        ],
    }

    // Middlewares, in order.
    let path = parsed.path
    for (const id of winner.middlewares) {
        const middleware = context.middlewares.find((entry) => entry.id === id)
        if (!middleware) {
            trace = {
                ...trace,
                hops: [
                    ...trace.hops,
                    {
                        kind: 'middleware',
                        label: id,
                        detail: 'Declared on the router but not defined: skipped.',
                        ok: true,
                    },
                ],
            }
            continue
        }
        const applied = applyMiddleware(middleware, request, parsed, path)
        path = applied.path ?? path
        const hop: Hop = {
            kind: 'middleware',
            label: middleware.name,
            detail: applied.detail,
            ok: applied.stop === undefined,
        }
        if (applied.stop)
            return fail(trace, hop, applied.stop.status, applied.stop.reason)
        trace = { ...trace, hops: [...trace.hops, hop] }
    }

    // Target.
    if (winner.target.type === 'service') {
        const serviceId = winner.target.serviceId
        const portId = winner.target.portId
        const service = context.services.find(
            (entry) => entry.serviceId === serviceId
        )
        const port = service?.ports.find((entry) => entry.id === portId)
        if (!service || !port) {
            return fail(
                trace,
                {
                    kind: 'service',
                    label: service?.name ?? 'Unknown service',
                    detail: 'The router points at a service or port that no longer exists.',
                    ok: false,
                },
                502,
                'The target is gone; the edge answers 502.'
            )
        }
        const { candidates } = candidatesFor(
            [{ serviceId, portId, weight: 1 }],
            context.services
        )
        const picked = pickCandidate('random', candidates, request, options)
        if (!picked) {
            return fail(
                trace,
                {
                    kind: 'service',
                    label: service.name,
                    detail: 'Every replica is down.',
                    ok: false,
                },
                503,
                `No healthy replica of ${service.name}, so the edge answers 503.`
            )
        }
        return finish(trace, service, port.number, picked.replica, path)
    }

    const lbId = winner.target.lbId
    const lb = context.loadBalancers.find((entry) => entry.id === lbId)
    if (!lb) {
        return fail(
            trace,
            {
                kind: 'lb',
                label: 'Unknown load balancer',
                detail: 'The router points at a load balancer that no longer exists.',
                ok: false,
            },
            502,
            'The load balancer is gone; the edge answers 502.'
        )
    }
    const { candidates, down } = candidatesFor(lb.targets, context.services)
    if (candidates.length === 0) {
        return fail(
            trace,
            {
                kind: 'lb',
                label: lb.name,
                detail: `No healthy target${down.length > 0 ? ` (down: ${down.join(', ')})` : ''}.`,
                ok: false,
            },
            503,
            `${lb.name} has no healthy replica to send this to.`
        )
    }
    const sticky = lb.sticky.enabled && request.stickyCookie !== undefined
    const picked = sticky
        ? (candidates[
              hashString(request.stickyCookie ?? '') % candidates.length
          ] ?? null)
        : pickCandidate(lb.algorithm, candidates, request, options)
    if (!picked) {
        return fail(
            trace,
            {
                kind: 'lb',
                label: lb.name,
                detail: 'No replica could be picked.',
                ok: false,
            },
            503,
            'No replica could be picked.'
        )
    }
    const service = context.services.find(
        (entry) => entry.serviceId === picked.serviceId
    )
    const port = service?.ports.find((entry) =>
        lb.targets.some(
            (target) =>
                target.serviceId === picked.serviceId &&
                target.portId === entry.id
        )
    )
    trace = {
        ...trace,
        hops: [
            ...trace.hops,
            {
                kind: 'lb',
                label: lb.name,
                detail: `${sticky ? `Sticky cookie “${lb.sticky.cookie}” pins the client to ${picked.key}.` : `${algorithmLabel(lb.algorithm)} picked ${picked.key} of ${String(candidates.length)} healthy replica${candidates.length === 1 ? '' : 's'}.`}${down.length > 0 ? ` Skipped (down): ${down.join(', ')}.` : ''}${lb.healthCheck ? ` Health checked every ${String(lb.healthCheck.intervalSeconds)} s on ${lb.healthCheck.path}.` : ''}`,
                ok: true,
            },
        ],
    }
    if (!service || !port) {
        return fail(
            trace,
            {
                kind: 'service',
                label: picked.serviceId,
                detail: 'The target port is gone.',
                ok: false,
            },
            502,
            'The target port is gone.'
        )
    }
    return finish(trace, service, port.number, picked.replica, path)
}

function finish(
    trace: Trace,
    service: ServiceTopology,
    port: number,
    replica: number,
    path: string
): Trace {
    return {
        ...trace,
        hops: [
            ...trace.hops,
            {
                kind: 'service',
                label: service.name,
                detail: `Port ${String(port)} (${service.internalName}).`,
                ok: true,
            },
            {
                kind: 'replica',
                label: `${service.internalName} #${String(replica + 1)}`,
                detail: `Receives ${path}.`,
                ok: true,
            },
        ],
        outcome: {
            status: 200,
            reason: `Served by ${service.name}, replica ${String(replica + 1)}.`,
        },
    }
}

function algorithmLabel(algorithm: LbAlgorithm): string {
    return algorithm === 'round_robin'
        ? 'Round robin'
        : algorithm === 'least_conn'
          ? 'Least connections'
          : algorithm === 'ip_hash'
            ? 'Client-address hashing'
            : algorithm === 'weighted'
              ? 'Weighted choice'
              : 'Random choice'
}

interface Applied {
    detail: string
    path?: string
    stop?: { status: number; reason: string }
}

function csv(value: string | undefined): string[] {
    return (value ?? '')
        .split(',')
        .map((item) => item.trim())
        .filter((item) => item !== '')
}

export function applyMiddleware(
    middleware: MiddlewareDecl,
    request: TraceRequest,
    parsed: ParsedUrl,
    path: string
): Applied {
    const config = middleware.config
    switch (middleware.kind) {
        case 'redirect-https':
            return parsed.scheme === 'http'
                ? {
                      detail: 'The request is plain HTTP, so it is redirected to HTTPS.',
                      stop: {
                          status: 308,
                          reason: `Redirected to https://${parsed.host}${path}.`,
                      },
                  }
                : { detail: 'Already HTTPS: nothing to redirect.' }
        case 'strip-prefix': {
            const prefixes = csv(config.prefixes)
            const hit = prefixes.find(
                (prefix) => path === prefix || path.startsWith(`${prefix}/`)
            )
            if (!hit)
                return {
                    detail: `None of ${prefixes.join(', ') || 'the prefixes'} is at the start of the path.`,
                }
            const stripped = path.slice(hit.length)
            return {
                detail: `Removes ${hit}; the service sees ${stripped.startsWith('/') ? stripped : `/${stripped}`}.`,
                path: stripped.startsWith('/') ? stripped : `/${stripped}`,
            }
        }
        case 'basic-auth':
            return headerOf(request.headers, 'authorization') === undefined
                ? {
                      detail: 'Credentials are required and the request has none.',
                      stop: { status: 401, reason: 'Authentication required.' },
                  }
                : {
                      detail: 'Credentials are present; they are checked against the stored users.',
                  }
        case 'ip-allow': {
            const ranges = csv(config.ranges)
            const allowed = ranges.some((range) =>
                cidrContains(range, request.clientIp)
            )
            return allowed
                ? {
                      detail: `${request.clientIp} is inside ${ranges.join(', ')}.`,
                  }
                : {
                      detail: `${request.clientIp} is outside ${ranges.join(', ') || 'the allowed ranges'}.`,
                      stop: {
                          status: 403,
                          reason: 'The client address is not allowed.',
                      },
                  }
        }
        case 'rate-limit':
            return {
                detail: `Allows ${config.average ?? '?'} requests per second per client (burst ${config.burst ?? '?'}); beyond that the answer is 429. Not evaluated in a single-request trace.`,
            }
        case 'headers':
            return {
                detail: `Sets ${csv(config.set).join(', ') || 'no'} header${csv(config.set).length === 1 ? '' : 's'} on the way through.`,
            }
        case 'compress':
            return { detail: 'Compresses responses the client accepts.' }
        case 'cors': {
            const origin = headerOf(request.headers, 'origin')
            const origins = csv(config.origins)
            if (origin === undefined)
                return { detail: 'No Origin header: CORS does not apply.' }
            return origins.includes('*') || origins.includes(origin)
                ? { detail: `${origin} is an allowed origin.` }
                : {
                      detail: `${origin} is not in ${origins.join(', ') || 'the allowed origins'}: the browser will block the response.`,
                  }
        }
    }
}

/** Builds the request the trace form starts from. */
export function defaultTraceRequest(host: string): TraceRequest {
    return {
        url: `https://${host}/`,
        method: 'GET',
        headers: {},
        clientIp: '203.0.113.7',
    }
}
