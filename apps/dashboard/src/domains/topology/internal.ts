/**
 * The `_internal` project: the platform's own services, seen the way a customer's are.
 *
 * Everything that really runs inside the platform (the control-plane services, the edge, the
 * databases, the mesh agent, the build tooling) is a service too. Showing them as one hidden
 * project gives operators the same views they already know (processes, ports, links, logs,
 * health) for the machinery under their own deployments, without ever offering to delete or
 * redeploy it from the customer UI.
 *
 * The data is REAL where it can be: every platform container comes from the engine, so names,
 * images, states, ports, CPU and memory are live. What the engine does not say is who talks to
 * whom, so the links come from the platform's own compose definitions and are labelled as such.
 */

export type InternalRole =
    'control-plane' | 'edge' | 'data' | 'interface' | 'mesh' | 'tooling'

export const INTERNAL_ROLE_LABEL: Record<InternalRole, string> = {
    'control-plane': 'Control plane',
    edge: 'Edge',
    data: 'Data',
    interface: 'Interface',
    mesh: 'Mesh',
    tooling: 'Tooling',
}

export interface InternalContainerLike {
    id: string
    name: string
    status: string
    health: string
    image: string | null
    managed: boolean
    cpuPercent: number | null
    memoryPercent: number | null
    restartCount: number | null
    ports: string[]
    startedAt: string | null
}

export interface InternalPort {
    container: number
    published: number | null
    protocol: 'tcp' | 'udp'
    /** The raw string the engine reported, kept for display. */
    raw: string
}

export interface InternalProcess {
    id: string
    containerName: string
    status: string
    health: string
    image: string | null
    ports: InternalPort[]
    cpuPercent: number | null
    memoryPercent: number | null
    /** Null when the platform did not report it: unknown, not zero. */
    restartCount: number | null
    startedAt: string | null
}

export interface InternalLink {
    from: string
    to: string
    label: string
    kind: 'http' | 'database' | 'cache' | 'mesh' | 'socket' | 'route'
}

export interface InternalService {
    /** `svc-fleet`, `traefik`, `global-db`. */
    name: string
    role: InternalRole
    description: string
    processes: InternalProcess[]
    ports: InternalPort[]
    running: number
    healthy: number
}

// ── names ────────────────────────────────────────────────────────────────────

/** `compose-svc-fleet-dev` becomes `svc-fleet`; `build-svc-node-agent-1` keeps its meaning. */
export function internalName(containerName: string): string {
    let name = containerName.replace(/^\//, '')
    name = name.replace(/^(compose|deployer|nextjs-nestjs)-/, '')
    name = name.replace(/-(dev|prod|\d+)$/, '')
    name = name.replace(/^build-/, '')
    return name === '' ? containerName : name
}

export function roleOf(name: string): InternalRole {
    if (/traefik|cloudflared|edge/.test(name)) return 'edge'
    if (/db|postgres|redis|valkey/.test(name)) return 'data'
    if (/node-agent|mesh/.test(name)) return 'mesh'
    if (/dashboard|setup|web|doc/.test(name)) return 'interface'
    if (/builder|drizzle|gateway/.test(name)) return 'tooling'
    return 'control-plane'
}

const DESCRIPTIONS: Record<string, string> = {
    traefik: 'The edge: terminates TLS and routes hostnames to services.',
    'global-db': 'The platform database: projects, services, releases, access.',
    'services-redis':
        'Shared cache and coordination for the platform services.',
    redis: 'Shared cache and coordination for the platform services.',
    'svc-fleet':
        'Nodes, mesh membership, DNS providers, registries and previews.',
    'svc-identity': 'Sign-in, roles, invitations, API keys and the audit log.',
    'svc-project': 'Projects, services, environments, variables and domains.',
    'svc-runtime':
        'Builds and deploys: releases, the queue, containers and databases.',
    'svc-orchestrator':
        'Boots the platform, installs, and decides when it is ready.',
    'svc-health': 'Health checks across the platform services.',
    'bff-v2': 'The dashboard’s API: one procedure per screen.',
    bff: 'The dashboard’s API: one procedure per screen.',
    dashboard: 'This dashboard.',
    'dashboard-dev': 'This dashboard.',
    'setup-v2': 'The first-run wizard, withdrawn once the node is configured.',
    'node-agent': 'The mesh agent: node identity, peers, settings, WireGuard.',
    'svc-node-agent': 'Builds the mesh agent image, then exits.',
    'dependency-builder': 'Builds the shared packages every service loads.',
    'drizzle-gateway': 'Database browser for the platform database.',
}

export function describeInternal(name: string): string {
    return DESCRIPTIONS[name] ?? 'A platform component.'
}

// ── ports ────────────────────────────────────────────────────────────────────

/** `0.0.0.0:3007->3007/tcp`, `:::5432->5432/tcp`, `3007/tcp`. */
export function parsePortString(raw: string): InternalPort | null {
    const [mapping = '', proto] = raw.split('/')
    const protocol: 'tcp' | 'udp' = proto === 'udp' ? 'udp' : 'tcp'
    const arrow = mapping.split('->')
    const containerPart = arrow[arrow.length - 1] ?? ''
    const container = Number(containerPart)
    if (!Number.isInteger(container) || container < 1) return null
    let published: number | null = null
    if (arrow.length > 1) {
        const left = arrow[0] ?? ''
        const number = Number(left.slice(left.lastIndexOf(':') + 1))
        published = Number.isInteger(number) && number > 0 ? number : null
    }
    return { container, published, protocol, raw }
}

// ── grouping ─────────────────────────────────────────────────────────────────

/**
 * Platform containers grouped into services. A service is every container whose cleaned name is
 * the same, so a replicated service shows its replicas as processes. Only containers the
 * platform did NOT deploy for a customer (`managed === false`) belong here.
 */
export function groupInternal(
    containers: readonly InternalContainerLike[]
): InternalService[] {
    const byName = new Map<string, InternalContainerLike[]>()
    for (const container of containers) {
        if (container.managed) continue
        const name = internalName(container.name)
        byName.set(name, [...(byName.get(name) ?? []), container])
    }
    const services: InternalService[] = []
    for (const [name, group] of byName) {
        const processes: InternalProcess[] = group.map((container) => ({
            id: container.id,
            containerName: container.name.replace(/^\//, ''),
            status: container.status,
            health: container.health,
            image: container.image,
            ports: container.ports
                .map(parsePortString)
                .filter((port): port is InternalPort => port !== null),
            cpuPercent: container.cpuPercent,
            memoryPercent: container.memoryPercent,
            restartCount: container.restartCount,
            startedAt: container.startedAt,
        }))
        const ports = dedupePorts(processes.flatMap((process) => process.ports))
        services.push({
            name,
            role: roleOf(name),
            description: describeInternal(name),
            processes,
            ports,
            running: processes.filter((process) => process.status === 'running')
                .length,
            healthy: processes.filter(
                (process) =>
                    process.status === 'running' &&
                    process.health !== 'unhealthy'
            ).length,
        })
    }
    return services.sort(
        (a, b) => a.role.localeCompare(b.role) || a.name.localeCompare(b.name)
    )
}

function dedupePorts(ports: readonly InternalPort[]): InternalPort[] {
    const seen = new Map<string, InternalPort>()
    for (const port of ports)
        seen.set(`${String(port.container)}/${port.protocol}`, port)
    return [...seen.values()].sort((a, b) => a.container - b.container)
}

// ── links ────────────────────────────────────────────────────────────────────

/**
 * Who talks to whom, from the platform's compose definitions. Labelled in the UI as "from the
 * deployment definition" because the engine does not report connections.
 */
export const PLATFORM_LINKS: readonly InternalLink[] = [
    { from: 'traefik', to: 'bff-v2', label: 'api host', kind: 'route' },
    {
        from: 'traefik',
        to: 'dashboard',
        label: 'dashboard host',
        kind: 'route',
    },
    { from: 'traefik', to: 'setup-v2', label: 'setup host', kind: 'route' },
    { from: 'dashboard', to: 'bff-v2', label: 'screens', kind: 'http' },
    {
        from: 'setup-v2',
        to: 'svc-orchestrator',
        label: 'install',
        kind: 'http',
    },
    {
        from: 'bff-v2',
        to: 'svc-orchestrator',
        label: 'boot gate',
        kind: 'http',
    },
    { from: 'bff-v2', to: 'svc-fleet', label: 'nodes, network', kind: 'http' },
    { from: 'bff-v2', to: 'svc-identity', label: 'access', kind: 'http' },
    { from: 'bff-v2', to: 'svc-project', label: 'projects', kind: 'http' },
    { from: 'bff-v2', to: 'svc-runtime', label: 'releases', kind: 'http' },
    { from: 'bff-v2', to: 'services-redis', label: 'cache', kind: 'cache' },
    { from: 'bff-v2', to: 'global-db', label: 'sql', kind: 'database' },
    { from: 'svc-fleet', to: 'global-db', label: 'sql', kind: 'database' },
    { from: 'svc-identity', to: 'global-db', label: 'sql', kind: 'database' },
    { from: 'svc-project', to: 'global-db', label: 'sql', kind: 'database' },
    { from: 'svc-runtime', to: 'global-db', label: 'sql', kind: 'database' },
    {
        from: 'svc-identity',
        to: 'services-redis',
        label: 'cache',
        kind: 'cache',
    },
    {
        from: 'svc-runtime',
        to: 'services-redis',
        label: 'queue',
        kind: 'cache',
    },
    {
        from: 'svc-fleet',
        to: 'node-agent',
        label: 'agent socket',
        kind: 'socket',
    },
    {
        from: 'svc-runtime',
        to: 'node-agent',
        label: 'agent socket',
        kind: 'socket',
    },
    {
        from: 'svc-project',
        to: 'node-agent',
        label: 'agent socket',
        kind: 'socket',
    },
    {
        from: 'svc-orchestrator',
        to: 'node-agent',
        label: 'launch, supervise',
        kind: 'socket',
    },
    {
        from: 'drizzle-gateway',
        to: 'global-db',
        label: 'browse',
        kind: 'database',
    },
]

/** Links whose two ends both exist in the grouped services (a stack without redis shows none to it). */
export function linksFor(services: readonly InternalService[]): InternalLink[] {
    const names = new Set(services.map((service) => service.name))
    return PLATFORM_LINKS.filter(
        (link) => names.has(link.from) && names.has(link.to)
    )
}
