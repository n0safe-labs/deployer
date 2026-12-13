import type {
    InternalLink,
    InternalPort,
    InternalProcess,
    InternalRole,
    InternalService,
} from '@/domains/topology/detect-match/internal'

/**
 * Pure model behind the platform map, list and sheet: lanes, health, links, blast radius.
 * Nothing here reads the network or the DOM.
 */

export type Health = 'healthy' | 'degraded' | 'down' | 'unknown'
export type LinkKind = InternalLink['kind']
/** Same four tones as the kit's `StatusMark`. */
export type MarkTone = 'live' | 'motion' | 'fault' | 'idle'

// ── lanes ────────────────────────────────────────────────────────────────────

/** Edge first (where traffic comes in), tooling last (what builds the rest). */
export const LANE_ORDER: readonly InternalRole[] = [
    'edge',
    'interface',
    'control-plane',
    'data',
    'mesh',
    'tooling',
]

export const LANE_LABEL: Record<InternalRole, string> = {
    edge: 'Edge',
    interface: 'Interface',
    'control-plane': 'Control plane',
    data: 'Data',
    mesh: 'Mesh',
    tooling: 'Tooling',
}

export const LANE_DESCRIPTION: Record<InternalRole, string> = {
    edge: 'Where traffic arrives: TLS and routing to the right service.',
    interface: 'What people open: the dashboard, its API and the setup wizard.',
    'control-plane':
        'The services that decide and do: projects, releases, nodes, access.',
    data: 'Where state is kept: the database and the shared cache.',
    mesh: 'The agent that gives each node its identity and its private network.',
    tooling: 'Builds and database tools that support the platform.',
}

export interface Lane {
    role: InternalRole
    label: string
    description: string
    services: InternalService[]
}

/** Services grouped by role in the fixed lane order. Empty lanes are left out; names sort inside a lane. */
export function lanesOf(services: readonly InternalService[]): Lane[] {
    return LANE_ORDER.flatMap((role) => {
        const inLane = services
            .filter((service) => service.role === role)
            .sort((a, b) => a.name.localeCompare(b.name))
        if (inLane.length === 0) return []
        return [
            {
                role,
                label: LANE_LABEL[role],
                description: LANE_DESCRIPTION[role],
                services: inLane,
            },
        ]
    })
}

// ── health ───────────────────────────────────────────────────────────────────

export const HEALTH_WORD: Record<Health, string> = {
    healthy: 'Healthy',
    degraded: 'Degraded',
    down: 'Down',
    unknown: 'Not reported',
}

export const HEALTH_TONE: Record<Health, MarkTone> = {
    healthy: 'live',
    degraded: 'fault',
    down: 'fault',
    unknown: 'idle',
}

const isRunning = (process: InternalProcess): boolean =>
    process.status === 'running'
const isUnhealthy = (process: InternalProcess): boolean =>
    process.health === 'unhealthy'

/**
 * unknown   no process was reported
 * down      none is running
 * degraded  some are not running, or a running one reports unhealthy
 * healthy   all run and none reports unhealthy
 */
export function healthOf(service: InternalService): Health {
    const processes = service.processes
    if (processes.length === 0) return 'unknown'
    const running = processes.filter(isRunning)
    if (running.length === 0) return 'down'
    if (running.length < processes.length || running.some(isUnhealthy))
        return 'degraded'
    return 'healthy'
}

export function healthWord(service: InternalService): string {
    return HEALTH_WORD[healthOf(service)]
}

/** "2/3" running of total. */
export function replicasLabel(service: InternalService): string {
    const running = service.processes.filter(isRunning).length
    return `${String(running)}/${String(service.processes.length)}`
}

function capitalise(text: string): string {
    return text === '' ? text : text.charAt(0).toUpperCase() + text.slice(1)
}

/** One container's state as a tone and a word. */
export function processState(process: InternalProcess): {
    tone: MarkTone
    word: string
} {
    if (!isRunning(process))
        return {
            tone: 'fault',
            word: capitalise(
                process.status === '' ? 'unknown' : process.status
            ),
        }
    if (isUnhealthy(process)) return { tone: 'fault', word: 'Unhealthy' }
    if (process.health === 'starting')
        return { tone: 'motion', word: 'Starting' }
    return { tone: 'live', word: 'Running' }
}

export interface Usage {
    /** Summed over the processes that report it; null when none does. */
    cpu: number | null
    /** Averaged over the processes that report it; null when none does. */
    memory: number | null
}

export function usageOf(service: InternalService): Usage {
    const cpus = service.processes.flatMap((process) =>
        process.cpuPercent === null ? [] : [process.cpuPercent]
    )
    const mems = service.processes.flatMap((process) =>
        process.memoryPercent === null ? [] : [process.memoryPercent]
    )
    return {
        cpu:
            cpus.length === 0
                ? null
                : cpus.reduce((sum, value) => sum + value, 0),
        memory:
            mems.length === 0
                ? null
                : mems.reduce((sum, value) => sum + value, 0) / mems.length,
    }
}

/** `3.2%`, or an em dash when the engine did not report it. */
export function percentLabel(value: number | null): string {
    return value === null || !Number.isFinite(value)
        ? '—'
        : `${value.toFixed(1)}%`
}

// ── ports ────────────────────────────────────────────────────────────────────

/** The port people reach it on: the first published one, else the lowest container port. */
export function mainPort(service: InternalService): InternalPort | null {
    const published = service.ports.filter((port) => port.published !== null)
    if (published.length > 0) {
        return (
            [...published].sort(
                (a, b) => (a.published ?? 0) - (b.published ?? 0)
            )[0] ?? null
        )
    }
    return (
        [...service.ports].sort((a, b) => a.container - b.container)[0] ?? null
    )
}

/** `3007` when published, `3007 (internal)` when only inside the network, `null` for none. */
export function mainPortLabel(service: InternalService): string | null {
    const port = mainPort(service)
    if (!port) return null
    return port.published === null
        ? `${String(port.container)} (internal)`
        : String(port.published)
}

export function portLabel(port: InternalPort): string {
    const proto = port.protocol
    return port.published === null
        ? `${String(port.container)}/${proto}, inside the network only`
        : `${String(port.published)} to ${String(port.container)}/${proto}`
}

// ── links ────────────────────────────────────────────────────────────────────

export const KIND_LABEL: Record<LinkKind, string> = {
    http: 'HTTP call',
    database: 'Database',
    cache: 'Cache or queue',
    mesh: 'Mesh',
    socket: 'Agent socket',
    route: 'Edge route',
}

/** SVG dash patterns: the kind is readable without colour. Empty is a solid line. */
export const KIND_DASH: Record<LinkKind, string> = {
    http: '',
    database: '9 4',
    cache: '2 4',
    mesh: '10 3 2 3',
    socket: '1 5',
    route: '16 5',
}

export const KIND_ORDER: readonly LinkKind[] = [
    'route',
    'http',
    'database',
    'cache',
    'socket',
    'mesh',
]

export interface ServiceLinks {
    /** Links where this service is the user ("from"). */
    out: InternalLink[]
    /** Links where this service is the one being used ("to"). */
    in: InternalLink[]
}

export function linksOf(
    service: Pick<InternalService, 'name'>,
    links: readonly InternalLink[]
): ServiceLinks {
    return {
        out: links.filter((link) => link.from === service.name),
        in: links.filter((link) => link.to === service.name),
    }
}

/**
 * Names of the services that directly or transitively depend on `name` (links read "from uses
 * to"), sorted. The service itself is never in its own list, even through a cycle.
 */
export function blastRadius(
    name: string,
    links: readonly InternalLink[]
): string[] {
    const found = new Set<string>()
    const queue = [name]
    while (queue.length > 0) {
        const current = queue.shift()
        if (current === undefined) break
        for (const link of links) {
            if (
                link.to !== current ||
                link.from === name ||
                found.has(link.from)
            )
                continue
            found.add(link.from)
            queue.push(link.from)
        }
    }
    return [...found].sort((a, b) => a.localeCompare(b))
}

/** "If this goes down: 3 services are affected" */
export function blastSentence(count: number): string {
    if (count === 0) return 'If this goes down: no other service is affected.'
    return `If this goes down: ${String(count)} ${count === 1 ? 'service is' : 'services are'} affected.`
}

/** Number of distinct services this one is connected to, in either direction. */
export function connectionCount(
    service: Pick<InternalService, 'name'>,
    links: readonly InternalLink[]
): number {
    const others = new Set<string>()
    for (const link of links) {
        if (link.from === service.name) others.add(link.to)
        else if (link.to === service.name) others.add(link.from)
    }
    return others.size
}

// ── summary ──────────────────────────────────────────────────────────────────

export interface Summary {
    total: number
    healthy: number
    degraded: number
    down: number
    unknown: number
}

export function summary(services: readonly InternalService[]): Summary {
    const counts: Summary = {
        total: services.length,
        healthy: 0,
        degraded: 0,
        down: 0,
        unknown: 0,
    }
    for (const service of services) counts[healthOf(service)] += 1
    return counts
}

// ── filtering (list) ─────────────────────────────────────────────────────────

export interface ListFilter {
    query: string
    role: InternalRole | 'all'
    health: Health | 'all'
}

export function filterServices(
    services: readonly InternalService[],
    filter: ListFilter
): InternalService[] {
    const needle = filter.query.trim().toLowerCase()
    return services.filter((service) => {
        if (filter.role !== 'all' && service.role !== filter.role) return false
        if (filter.health !== 'all' && healthOf(service) !== filter.health)
            return false
        if (needle === '') return true
        return (
            service.name.toLowerCase().includes(needle) ||
            service.description.toLowerCase().includes(needle) ||
            LANE_LABEL[service.role].toLowerCase().includes(needle)
        )
    })
}
