import type { ProjectTopologyState } from '../core/seed'
import type {
    LoadBalancerDecl,
    MiddlewareDecl,
    PortDecl,
    RouterDecl,
    ServiceTopology,
} from '../core/types'

/**
 * Turns a project's routing model into Traefik v3 DYNAMIC configuration (the file provider): the
 * routers, services and middlewares, as YAML. It is a pure function of the state, so the same
 * state always gives the same text and a diff between two versions shows exactly what changed.
 *
 * What Traefik cannot say is reported in `warnings` rather than silently dropped: entrypoints
 * belong to the static configuration, the open-source load balancer has no least-connections,
 * client-address or random algorithm, health-check thresholds have no setting, and so on.
 */

export interface TraefikOptions {
    /**
     * Appended to hosts that have no dot (`api` becomes `api.<hostSuffix>`), so one declaration
     * can serve production, staging and previews under different base domains.
     */
    hostSuffix?: string
}

export interface TraefikResult {
    yaml: string
    warnings: string[]
}

// ── a small YAML emitter ─────────────────────────────────────────────────────

export type YamlValue =
    | string
    | number
    | boolean
    | null
    | YamlValue[]
    | { [key: string]: YamlValue | undefined }

const PLAIN = /^[A-Za-z_][A-Za-z0-9_./-]*$/
const RESERVED = new Set([
    'true',
    'false',
    'null',
    'yes',
    'no',
    'on',
    'off',
    '~',
    'y',
    'n',
])

function scalar(value: string | number | boolean | null): string {
    if (value === null) return 'null'
    if (typeof value === 'number')
        return Number.isFinite(value) ? String(value) : '0'
    if (typeof value === 'boolean') return value ? 'true' : 'false'
    if (PLAIN.test(value) && !RESERVED.has(value.toLowerCase())) return value
    return JSON.stringify(value)
}

function isScalar(
    value: YamlValue | undefined
): value is string | number | boolean | null {
    return value === null || typeof value !== 'object'
}

function emit(value: YamlValue, indent: number): string[] {
    const pad = ' '.repeat(indent)
    if (Array.isArray(value)) {
        const out: string[] = []
        for (const item of value) {
            if (isScalar(item)) {
                out.push(`${pad}- ${scalar(item)}`)
            } else if (Array.isArray(item)) {
                out.push(`${pad}- ${JSON.stringify(item)}`)
            } else {
                const inner = emit(item, indent + 2)
                if (inner.length === 0) {
                    out.push(`${pad}- {}`)
                } else {
                    out.push(
                        `${pad}- ${(inner[0] ?? '').slice(indent + 2)}`,
                        ...inner.slice(1)
                    )
                }
            }
        }
        return out
    }
    if (isScalar(value)) return [`${pad}${scalar(value)}`]
    const out: string[] = []
    for (const [key, child] of Object.entries(value)) {
        if (child === undefined) continue
        const name = PLAIN.test(key) ? key : JSON.stringify(key)
        if (isScalar(child)) {
            out.push(`${pad}${name}: ${scalar(child)}`)
        } else if (Array.isArray(child)) {
            if (child.length === 0) out.push(`${pad}${name}: []`)
            else out.push(`${pad}${name}:`, ...emit(child, indent + 2))
        } else if (Object.values(child).every((entry) => entry === undefined)) {
            out.push(`${pad}${name}: {}`)
        } else {
            out.push(`${pad}${name}:`, ...emit(child, indent + 2))
        }
    }
    return out
}

/** Block-style YAML with two-space indentation, keys in insertion order, a trailing newline. */
export function toYaml(value: YamlValue): string {
    return `${emit(value, 0).join('\n')}\n`
}

// ── names ────────────────────────────────────────────────────────────────────

export function slugify(text: string): string {
    const slug = text
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
    return slug === '' ? 'item' : slug
}

class Names {
    private readonly used = new Set<string>()

    take(base: string): string {
        const root = slugify(base)
        let name = root
        let suffix = 2
        while (this.used.has(name)) {
            name = `${root}-${String(suffix)}`
            suffix += 1
        }
        this.used.add(name)
        return name
    }
}

// ── rules ────────────────────────────────────────────────────────────────────

const quote = (text: string): string => `\`${text.replace(/`/g, '')}\``

function escapeRegex(text: string): string {
    return text.replace(/[.+?^${}()|[\]\\]/g, '\\$&')
}

function applySuffix(host: string, suffix: string | undefined): string {
    const clean = host.trim().toLowerCase()
    if (
        suffix === undefined ||
        suffix.trim() === '' ||
        clean.includes('.') ||
        clean === '*'
    )
        return clean
    return `${clean}.${suffix.trim().replace(/^\./, '').toLowerCase()}`
}

function hostPart(host: string): string {
    if (!host.includes('*')) return `Host(${quote(host)})`
    const pattern = `^${host.split('*').map(escapeRegex).join('[^.]+')}$`
    return `HostRegexp(${quote(pattern)})`
}

function anyOf(parts: string[]): string {
    return parts.length === 1 ? (parts[0] ?? '') : `(${parts.join(' || ')})`
}

/** The Traefik rule for a router: hosts, path prefix, methods and headers joined with `&&`. */
export function ruleFor(
    router: RouterDecl,
    options: TraefikOptions = {}
): string {
    const parts: string[] = []
    const hosts = router.hosts
        .filter((host) => host.trim() !== '')
        .map((host) => applySuffix(host, options.hostSuffix))
    if (hosts.length > 0) parts.push(anyOf(hosts.map(hostPart)))
    if (
        router.pathPrefix !== null &&
        router.pathPrefix !== '' &&
        router.pathPrefix !== '/'
    ) {
        parts.push(`PathPrefix(${quote(router.pathPrefix)})`)
    }
    if (router.methods.length > 0)
        parts.push(
            anyOf(
                router.methods.map(
                    (method) => `Method(${quote(method.toUpperCase())})`
                )
            )
        )
    for (const [name, value] of Object.entries(router.headers))
        parts.push(`Header(${quote(name)}, ${quote(value)})`)
    return parts.length === 0 ? `PathPrefix(${quote('/')})` : parts.join(' && ')
}

// ── middlewares ──────────────────────────────────────────────────────────────

function csv(value: string | undefined): string[] {
    return (value ?? '')
        .split(',')
        .map((item) => item.trim())
        .filter((item) => item !== '')
}

const HEADER_DEFAULTS: Record<string, string> = {
    'strict-transport-security': 'max-age=31536000; includeSubDomains',
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'referrer-policy': 'strict-origin-when-cross-origin',
    'x-xss-protection': '0',
    'permissions-policy': 'geolocation=(), microphone=(), camera=()',
}

function middlewareBody(
    middleware: MiddlewareDecl,
    fileName: string,
    warn: (message: string) => void
): YamlValue {
    const config = middleware.config
    switch (middleware.kind) {
        case 'redirect-https':
            return { redirectScheme: { scheme: 'https', permanent: true } }
        case 'strip-prefix': {
            const prefixes = csv(config.prefixes)
            if (prefixes.length === 0)
                warn(
                    `Middleware “${middleware.name}” strips no prefix: add at least one.`
                )
            return { stripPrefix: { prefixes } }
        }
        case 'basic-auth': {
            const users = csv(config.users)
            warn(
                `Middleware “${middleware.name}” reads its ${String(users.length)} user${users.length === 1 ? '' : 's'} from /etc/traefik/auth/${fileName}.htpasswd; the dashboard never writes password hashes into this file, so create that file on the host.`
            )
            return {
                basicAuth: {
                    usersFile: `/etc/traefik/auth/${fileName}.htpasswd`,
                },
            }
        }
        case 'ip-allow': {
            const ranges = csv(config.ranges)
            if (ranges.length === 0)
                warn(
                    `Middleware “${middleware.name}” lists no address range, so it would block every client.`
                )
            return { ipAllowList: { sourceRange: ranges } }
        }
        case 'rate-limit': {
            const average = Number(config.average)
            const burst = Number(config.burst)
            if (!Number.isFinite(average) || average <= 0)
                warn(
                    `Middleware “${middleware.name}” has no average rate: Traefik’s default applies.`
                )
            return {
                rateLimit: {
                    average:
                        Number.isFinite(average) && average > 0
                            ? average
                            : undefined,
                    burst:
                        Number.isFinite(burst) && burst > 0 ? burst : undefined,
                },
            }
        }
        case 'headers': {
            const headers: Record<string, string> = {}
            for (const entry of csv(config.set)) {
                const split = entry.search(/[:=]/)
                const name = (
                    split === -1 ? entry : entry.slice(0, split)
                ).trim()
                const given = split === -1 ? '' : entry.slice(split + 1).trim()
                const value =
                    given !== ''
                        ? given
                        : (HEADER_DEFAULTS[name.toLowerCase()] ?? '')
                if (name === '') continue
                if (value === '') {
                    warn(
                        `Header ${name} in “${middleware.name}” has no value and no known default: written empty.`
                    )
                }
                headers[name] = value
            }
            return { headers: { customResponseHeaders: headers } }
        }
        case 'compress':
            return { compress: {} }
        case 'cors': {
            const origins = csv(config.origins)
            if (origins.length === 0)
                warn(
                    `Middleware “${middleware.name}” allows no origin, so browsers will block every cross-origin call.`
                )
            const methods = csv(config.methods)
            const allowHeaders = csv(config.headers)
            const maxAge = Number(config.maxAge)
            return {
                headers: {
                    accessControlAllowOriginList: origins,
                    accessControlAllowMethods:
                        methods.length > 0
                            ? methods
                            : [
                                  'GET',
                                  'POST',
                                  'PUT',
                                  'PATCH',
                                  'DELETE',
                                  'OPTIONS',
                              ],
                    accessControlAllowHeaders:
                        allowHeaders.length > 0 ? allowHeaders : undefined,
                    accessControlMaxAge:
                        Number.isFinite(maxAge) && maxAge > 0 ? maxAge : 600,
                },
            }
        }
    }
}

// ── services ─────────────────────────────────────────────────────────────────

function serverUrl(service: ServiceTopology, port: PortDecl): string {
    const scheme =
        port.protocol === 'https'
            ? 'https'
            : port.protocol === 'grpc'
              ? 'h2c'
              : 'http'
    return `${scheme}://${service.internalName}:${String(port.number)}`
}

function seconds(value: number): string {
    return `${String(Math.max(1, Math.round(value)))}s`
}

const ALGORITHM_NOTE: Partial<Record<LoadBalancerDecl['algorithm'], string>> = {
    least_conn: 'least connections',
    ip_hash: 'client-address hashing',
    random: 'random choice',
}

// ── the generator ────────────────────────────────────────────────────────────

export function toTraefikConfig(
    state: ProjectTopologyState,
    options: TraefikOptions = {}
): TraefikResult {
    const warnings: string[] = []
    const warn = (message: string): void => {
        if (!warnings.includes(message)) warnings.push(message)
    }

    const routerNames = new Names()
    const serviceNames = new Names()
    const middlewareNames = new Names()
    const transportNames = new Names()

    const routers: Record<string, YamlValue> = {}
    const services: Record<string, YamlValue> = {}
    const middlewares: Record<string, YamlValue> = {}
    const transports: Record<string, YamlValue> = {}

    // Middlewares first: routers refer to them by name.
    const middlewareName = new Map<string, string>()
    for (const middleware of state.middlewares) {
        const name = middlewareNames.take(middleware.name)
        middlewareName.set(middleware.id, name)
        middlewares[name] = middlewareBody(middleware, name, warn)
    }

    const entrypointName = new Map(
        state.entrypoints.map(
            (entry) => [entry.id, slugify(entry.name)] as const
        )
    )
    const usedEntrypoints = new Set<string>()

    // Services: one per direct target, one per load balancer (plus one child per extra target).
    const directNames = new Map<string, string>()
    const lbNames = new Map<
        string,
        { service: string; extra: string[] } | null
    >()

    function directService(serviceId: string, portId: string): string | null {
        const service = state.services.find(
            (entry) => entry.serviceId === serviceId
        )
        const port = service?.ports.find((entry) => entry.id === portId)
        if (!service || !port) return null
        const key = `${serviceId}|${portId}`
        const existing = directNames.get(key)
        if (existing !== undefined) return existing
        const name = serviceNames.take(`${service.name}-${String(port.number)}`)
        directNames.set(key, name)
        services[name] = {
            loadBalancer: {
                servers: [{ url: serverUrl(service, port) }],
                passHostHeader: true,
            },
        }
        return name
    }

    function loadBalancerService(
        lb: LoadBalancerDecl,
        routerName: string
    ): { service: string; extra: string[] } | null {
        if (lbNames.has(lb.id)) return lbNames.get(lb.id) ?? null

        const resolved = lb.targets.flatMap((target) => {
            const service = state.services.find(
                (entry) => entry.serviceId === target.serviceId
            )
            const port = service?.ports.find(
                (entry) => entry.id === target.portId
            )
            return service && port
                ? [{ service, port, weight: target.weight }]
                : []
        })
        if (resolved.length < lb.targets.length) {
            warn(
                `Load balancer “${lb.name}” has ${String(lb.targets.length - resolved.length)} target(s) whose service or port no longer exists: left out.`
            )
        }
        if (resolved.length === 0) {
            warn(
                `Load balancer “${lb.name}” has no usable target, so router “${routerName}” is not written.`
            )
            lbNames.set(lb.id, null)
            return null
        }

        const note = ALGORITHM_NOTE[lb.algorithm]
        if (note !== undefined) {
            warn(
                `“${lb.name}” asks for ${note}: open-source Traefik has no such algorithm and uses weighted round robin instead.`
            )
        }
        if (lb.healthCheck) {
            if (
                lb.healthCheck.healthyThreshold > 1 ||
                lb.healthCheck.unhealthyThreshold > 1
            ) {
                warn(
                    `“${lb.name}”: health-check thresholds have no Traefik setting; one failed probe takes a server out and one good probe puts it back.`
                )
            }
        }

        const name = serviceNames.take(lb.name)
        const healthCheck = lb.healthCheck
            ? {
                  path: lb.healthCheck.path,
                  interval: seconds(lb.healthCheck.intervalSeconds),
                  timeout: seconds(lb.healthCheck.timeoutSeconds),
              }
            : undefined
        const cookie = lb.sticky.enabled
            ? {
                  cookie: {
                      name: lb.sticky.cookie,
                      maxAge: Math.max(0, Math.round(lb.sticky.ttlSeconds)),
                  },
              }
            : undefined

        let transport: string | undefined
        if (lb.timeoutSeconds > 0) {
            transport = transportNames.take(`${lb.name}-timeouts`)
            transports[transport] = {
                forwardingTimeouts: {
                    responseHeaderTimeout: seconds(lb.timeoutSeconds),
                },
            }
        }

        const child = (target: (typeof resolved)[number]): YamlValue => ({
            loadBalancer: {
                servers: [{ url: serverUrl(target.service, target.port) }],
                passHostHeader: true,
                healthCheck,
                sticky: cookie,
                serversTransport: transport,
            },
        })

        const extra: string[] = []
        const first = resolved[0]
        if (resolved.length === 1 && first) {
            services[name] = child(first)
        } else {
            const weighted: YamlValue[] = []
            for (const target of resolved) {
                const childName = serviceNames.take(
                    `${lb.name}-${target.service.name}-${String(target.port.number)}`
                )
                extra.push(childName)
                services[childName] = child(target)
                weighted.push({
                    name: childName,
                    weight: Math.max(0, Math.round(target.weight)),
                })
            }
            services[name] = {
                weighted: { services: weighted, sticky: cookie },
            }
            if (lb.algorithm !== 'weighted') {
                warn(
                    `“${lb.name}” balances between ${String(resolved.length)} services, so it is written as a weighted service: traffic follows the target weights, not “${lb.algorithm.replace('_', ' ')}”.`
                )
            }
        }

        const result = { service: name, extra }
        lbNames.set(lb.id, result)
        return result
    }

    // Balancer-level middlewares (retry, circuit breaker) are shared by every router that uses it.
    const lbMiddlewares = new Map<string, string[]>()
    function balancerMiddlewares(lb: LoadBalancerDecl): string[] {
        const existing = lbMiddlewares.get(lb.id)
        if (existing) return existing
        const names: string[] = []
        if (lb.circuitBreaker.enabled) {
            const name = middlewareNames.take(`${lb.name}-circuit-breaker`)
            const ratio = Math.min(
                1,
                Math.max(0, lb.circuitBreaker.errorRatioPercent / 100)
            )
            middlewares[name] = {
                circuitBreaker: {
                    expression: `ResponseCodeRatio(500, 600, 0, 600) > ${String(ratio)}`,
                },
            }
            names.push(name)
        }
        if (lb.retries > 0) {
            const name = middlewareNames.take(`${lb.name}-retry`)
            middlewares[name] = { retry: { attempts: Math.round(lb.retries) } }
            names.push(name)
        }
        if (names.length > 0) {
            warn(
                `“${lb.name}”: retries and the circuit breaker are written as middlewares (${names.join(', ')}) and added after each router’s own middlewares.`
            )
        }
        lbMiddlewares.set(lb.id, names)
        return names
    }

    for (const router of state.routers) {
        if (!router.enabled) {
            warn(`Router “${router.name}” is disabled, so it is not written.`)
            continue
        }

        let serviceName: string | null
        let attached: string[] = []
        if (router.target.type === 'service') {
            serviceName = directService(
                router.target.serviceId,
                router.target.portId
            )
            if (serviceName === null)
                warn(
                    `Router “${router.name}” points at a service or port that no longer exists, so it is not written.`
                )
        } else {
            const lbId = router.target.lbId
            const lb = state.loadBalancers.find((entry) => entry.id === lbId)
            if (!lb) {
                warn(
                    `Router “${router.name}” points at a load balancer that no longer exists, so it is not written.`
                )
                serviceName = null
            } else {
                serviceName =
                    loadBalancerService(lb, router.name)?.service ?? null
                if (serviceName !== null) attached = balancerMiddlewares(lb)
            }
        }
        if (serviceName === null) continue

        const names: string[] = []
        for (const id of router.middlewares) {
            const name = middlewareName.get(id)
            if (name === undefined)
                warn(
                    `Router “${router.name}” lists a middleware that is not defined: left out.`
                )
            else names.push(name)
        }

        const entrypoints: string[] = []
        for (const id of router.entrypoints) {
            const name = entrypointName.get(id)
            if (name === undefined)
                warn(
                    `Router “${router.name}” listens on an entrypoint that no longer exists: left out.`
                )
            else {
                entrypoints.push(name)
                usedEntrypoints.add(id)
            }
        }

        const name = routerNames.take(router.name)
        routers[name] = {
            rule: ruleFor(router, options),
            entryPoints: entrypoints.length > 0 ? entrypoints : undefined,
            middlewares:
                names.length + attached.length > 0
                    ? [...names, ...attached]
                    : undefined,
            service: serviceName,
            priority: router.priority ?? undefined,
            tls: router.tls ? {} : undefined,
        }
    }

    const enabled = state.routers.filter((router) => router.enabled)
    if (
        enabled.length > 1 &&
        enabled.some((router) => router.priority === null)
    ) {
        warn(
            'Routers without a priority use Traefik’s own order (the longest rule wins), which can differ from the dashboard’s simulation when a rule mixes hosts, paths and methods. Set a priority where the order matters.'
        )
    }
    if (usedEntrypoints.size > 0) {
        const described = state.entrypoints
            .filter((entry) => usedEntrypoints.has(entry.id))
            .map((entry) => `${slugify(entry.name)} on :${String(entry.port)}`)
            .join(', ')
        warn(
            `Entrypoints belong to Traefik’s static configuration, not this file. Make sure it declares: ${described}.`
        )
    }

    const http: Record<string, YamlValue> = {}
    if (Object.keys(routers).length > 0) http.routers = routers
    if (Object.keys(services).length > 0) http.services = services
    if (Object.keys(middlewares).length > 0) http.middlewares = middlewares
    if (Object.keys(transports).length > 0) http.serversTransports = transports

    const body =
        Object.keys(http).length === 0 ? 'http: {}\n' : toYaml({ http })
    return {
        yaml: `# Traefik v3 dynamic configuration, generated by Deployer.\n${body}`,
        warnings,
    }
}
