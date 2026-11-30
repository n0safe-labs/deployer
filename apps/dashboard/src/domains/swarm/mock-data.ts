import { createStore } from '@/mocks/store'
import { between, hash, hexId, int, pick, rng } from '@/mocks/random'

import {
    EVENT_TYPES,
    cidrContains,
    defaultGateway,
    formatIp,
    parseCidr,
    placementPreview,
    severityRank,
    type EngineEventLike,
    type PlacementNode,
    type Severity,
    type UpdateState,
} from './model'

/**
 * Sample data for the swarm screens whose backend the BFF does not expose yet: services, tasks,
 * networks, the engine event stream and image scans. Shapes follow the fleet cluster contracts
 * (`/cluster/services`, `/cluster/tasks`, scale and rollback). Everything is derived from a name or
 * an id so a thing looks the same on every visit; the stores keep what you change until a reload.
 *
 * Where the real fleet already knows something (container names, images, ports, node names, roles
 * and labels) the seeds are built from it, so the preview reads like the user's own machines.
 */

const BOOT = Date.now()
const HOUR = 3_600_000
const DAY = 24 * HOUR

/** How long a rolling update, a rollback or a scale takes to settle in the preview. */
export const SETTLE_MS = 9_000

// ─── Nodes ──────────────────────────────────────────────────────────────────

export const SAMPLE_NODES: PlacementNode[] = [
    { name: 'node-a', role: 'manager', labels: { zone: 'eu-west' }, schedulable: true },
    { name: 'node-b', role: 'worker', labels: { zone: 'eu-west' }, schedulable: true },
    { name: 'node-c', role: 'worker', labels: { zone: 'eu-central' }, schedulable: true },
]

// ─── Services ───────────────────────────────────────────────────────────────

export interface ContainerLite {
    name: string
    image: string | null
    status: string
    ports: readonly string[]
    managedServiceId: string | null
}

export interface ServiceMount {
    type: 'volume' | 'bind'
    source: string
    target: string
    mode: 'rw' | 'ro'
}

export interface UpdateConfig {
    parallelism: number
    delayMs: number
    failureAction: 'pause' | 'continue' | 'rollback'
    order: 'stop-first' | 'start-first'
    monitorMs: number
}

export interface ServiceSeed {
    name: string
    image: string
    mode: 'replicated' | 'global'
    replicas: number
    /** Replicas that run when nothing has touched the service; fewer than `replicas` means it is stuck. */
    stuckAt: number | null
    ports: string[]
    networks: string[]
    constraints: string[]
    mounts: ServiceMount[]
    updateConfig: UpdateConfig
    origin: 'containers' | 'sample'
}

export interface HistoryEntry {
    id: string
    at: string
    kind: 'update' | 'rollback' | 'scale' | 'force'
    from: string
    to: string
    outcome: 'completed' | 'paused' | 'rolled back'
    note: string
}

export interface SwarmService {
    id: string
    name: string
    image: string
    previousImage: string | null
    mode: 'replicated' | 'global'
    desired: number
    running: number
    /** A rollout or a scale is in flight right now. */
    moving: boolean
    update: UpdateState
    updateMessage: string
    ports: string[]
    nodes: string[]
    networks: string[]
    constraints: string[]
    mounts: ServiceMount[]
    updateConfig: UpdateConfig
    createdAt: string
    updatedAt: string
    history: HistoryEntry[]
    origin: 'containers' | 'sample'
}

export interface SwarmTask {
    id: string
    serviceName: string
    slot: number
    node: string
    image: string
    desiredState: string
    state: string
    error: string | null
    createdAt: string
    /** Past versions of a slot, kept by the engine for a while. */
    historic: boolean
}

export interface ServiceOverride {
    replicas?: number
    removed?: boolean
    image?: string
    previousImage?: string | null
    action?: 'scale' | 'update' | 'rollback'
    actionAt?: number
    /** Running count at the moment of a scale, so the bar can move from it. */
    runningAtAction?: number
    fixed?: boolean
    history?: HistoryEntry[]
}

export const serviceStore = createStore<{ rev: number; byName: Record<string, ServiceOverride> }>(() => ({
    rev: 0,
    byName: {},
}))

export function patchService(name: string, patch: (current: ServiceOverride) => ServiceOverride) {
    serviceStore.update((state) => ({
        rev: state.rev + 1,
        byName: { ...state.byName, [name]: patch(state.byName[name] ?? {}) },
    }))
}

const DEFAULT_UPDATE: UpdateConfig = {
    parallelism: 1,
    delayMs: 10_000,
    failureAction: 'pause',
    order: 'stop-first',
    monitorMs: 5_000,
}

const SAMPLE_SEEDS: ServiceSeed[] = [
    {
        name: 'shop-web',
        image: 'ghcr.io/acme/shop-web:3.8.1',
        mode: 'replicated',
        replicas: 3,
        stuckAt: null,
        ports: ['*:8080->80/tcp'],
        networks: ['shop', 'deployer_edge'],
        constraints: [],
        mounts: [],
        updateConfig: { ...DEFAULT_UPDATE, order: 'start-first', failureAction: 'rollback' },
        origin: 'sample',
    },
    {
        name: 'shop-api',
        image: 'ghcr.io/acme/shop-api:2.14.0',
        mode: 'replicated',
        replicas: 4,
        stuckAt: null,
        ports: ['*:3000->3000/tcp'],
        networks: ['shop', 'deployer_edge'],
        constraints: ['node.role==worker'],
        mounts: [{ type: 'volume', source: 'shop_uploads', target: '/app/uploads', mode: 'rw' }],
        updateConfig: { ...DEFAULT_UPDATE, parallelism: 2 },
        origin: 'sample',
    },
    {
        name: 'shop-worker',
        image: 'ghcr.io/acme/shop-worker:2.14.0',
        mode: 'replicated',
        replicas: 2,
        stuckAt: 1,
        ports: [],
        networks: ['shop'],
        constraints: ['node.role==worker'],
        mounts: [],
        updateConfig: DEFAULT_UPDATE,
        origin: 'sample',
    },
    {
        name: 'edge-proxy',
        image: 'traefik:v3.1.4',
        mode: 'global',
        replicas: 0,
        stuckAt: null,
        ports: ['*:80->80/tcp', '*:443->443/tcp'],
        networks: ['deployer_edge'],
        constraints: [],
        mounts: [{ type: 'bind', source: '/var/run/docker.sock', target: '/var/run/docker.sock', mode: 'ro' }],
        updateConfig: { ...DEFAULT_UPDATE, order: 'start-first' },
        origin: 'sample',
    },
    {
        name: 'node-exporter',
        image: 'prom/node-exporter:v1.8.2',
        mode: 'global',
        replicas: 0,
        stuckAt: null,
        ports: [],
        networks: ['monitoring'],
        constraints: [],
        mounts: [{ type: 'bind', source: '/proc', target: '/host/proc', mode: 'ro' }],
        updateConfig: { ...DEFAULT_UPDATE, parallelism: 0, delayMs: 0, failureAction: 'continue' },
        origin: 'sample',
    },
    {
        name: 'redis-cache',
        image: 'redis:7.4-alpine',
        mode: 'replicated',
        replicas: 1,
        stuckAt: null,
        ports: [],
        networks: ['shop'],
        constraints: [],
        mounts: [{ type: 'volume', source: 'redis_data', target: '/data', mode: 'rw' }],
        updateConfig: DEFAULT_UPDATE,
        origin: 'sample',
    },
]

/** `shop-api-1`, `/shop_api_2`, `shop-api.1.x8s0…` all belong to the service `shop-api`. */
export function deriveServiceName(containerName: string): string {
    const name = containerName.replace(/^\//, '')
    if (/\.\d+\.[a-z0-9]{10,}$/.test(name)) return name.split('.')[0] ?? name
    return name.replace(/[-_.]\d+$/, '')
}

/**
 * Services for the screen: the real containers grouped into services (the engine in swarm mode
 * names task containers after their service), then the sample services that are not already there,
 * so an empty or tiny engine still shows a whole screen.
 */
export function serviceSeeds(containers: readonly ContainerLite[]): ServiceSeed[] {
    const groups = new Map<string, ContainerLite[]>()
    for (const container of containers) {
        const name = deriveServiceName(container.name)
        if (name === '') continue
        groups.set(name, [...(groups.get(name) ?? []), container])
    }
    const derived: ServiceSeed[] = [...groups.entries()]
        .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
        .slice(0, 8)
        .map(([name, group]) => {
            const first = group[0]
            const running = group.filter((c) => c.status === 'running').length
            const stack = name.split(/[-_]/)[0] ?? name
            return {
                name,
                image: first?.image ?? `${name}:latest`,
                mode: 'replicated' as const,
                replicas: Math.min(6, group.length),
                stuckAt: running < group.length ? Math.min(6, running) : null,
                ports: [...new Set(group.flatMap((c) => [...c.ports]))].slice(0, 3),
                networks: [stack === name ? `${name}_default` : stack, 'deployer_edge'],
                constraints: [],
                mounts: [],
                updateConfig: DEFAULT_UPDATE,
                origin: 'containers' as const,
            }
        })
    const taken = new Set(derived.map((seed) => seed.name))
    const samples = SAMPLE_SEEDS.filter((seed) => !taken.has(seed.name))
    return [...derived, ...samples.slice(0, Math.max(4, 8 - derived.length))]
}

export function imageTag(image: string): { repo: string; tag: string } {
    const withoutDigest = image.split('@')[0] ?? image
    const slash = withoutDigest.lastIndexOf('/')
    const colon = withoutDigest.lastIndexOf(':')
    if (colon > slash) return { repo: withoutDigest.slice(0, colon), tag: withoutDigest.slice(colon + 1) }
    return { repo: withoutDigest, tag: 'latest' }
}

/** The tag before this one: one patch (or minor, or build) back for a version, a short sha otherwise. */
export function previousImageOf(image: string): string {
    const { repo, tag } = imageTag(image)
    const match = /^(v?)(\d+)\.(\d+)(?:\.(\d+))?(.*)$/.exec(tag)
    if (match) {
        const [, v = '', major = '0', minor = '0', patch, rest = ''] = match
        if (patch !== undefined && Number(patch) > 0) {
            return `${repo}:${v}${major}.${minor}.${String(Number(patch) - 1)}${rest}`
        }
        if (Number(minor) > 0) {
            return `${repo}:${v}${major}.${String(Number(minor) - 1)}${patch === undefined ? '' : '.0'}${rest}`
        }
    }
    return `${repo}:sha-${hexId(`prev:${image}`, 7)}`
}

function seedHistory(seed: ServiceSeed): HistoryEntry[] {
    const random = rng(`history:${seed.name}`)
    const current = seed.image
    const older = previousImageOf(current)
    const oldest = previousImageOf(older)
    const entries: HistoryEntry[] = [
        {
            id: hexId(`h1:${seed.name}`, 8),
            at: new Date(BOOT - int(random, 3, 9) * DAY).toISOString(),
            kind: 'update',
            from: oldest,
            to: older,
            outcome: 'completed',
            note: 'Rolling update finished with every task healthy.',
        },
    ]
    if (seed.stuckAt !== null) {
        entries.unshift({
            id: hexId(`h2:${seed.name}`, 8),
            at: new Date(BOOT - int(random, 2, 5) * HOUR).toISOString(),
            kind: 'update',
            from: older,
            to: current,
            outcome: 'paused',
            note: 'Paused after a task exited with code 1 during the monitor period.',
        })
    } else {
        entries.unshift({
            id: hexId(`h3:${seed.name}`, 8),
            at: new Date(BOOT - int(random, 1, 30) * HOUR).toISOString(),
            kind: 'update',
            from: older,
            to: current,
            outcome: 'completed',
            note: 'Rolling update finished with every task healthy.',
        })
        if (hash(seed.name) % 3 === 0) {
            entries.push({
                id: hexId(`h4:${seed.name}`, 8),
                at: new Date(BOOT - 6 * DAY - HOUR).toISOString(),
                kind: 'rollback',
                from: older,
                to: oldest,
                outcome: 'rolled back',
                note: 'Rolled back by an operator after error rates rose.',
            })
        }
    }
    return entries.sort((a, b) => b.at.localeCompare(a.at))
}

/** Folds the stored changes over the seeds. A removed service disappears. */
export function buildServices(
    seeds: readonly ServiceSeed[],
    nodes: readonly PlacementNode[],
    overrides: Readonly<Record<string, ServiceOverride>>,
    now: number
): SwarmService[] {
    const out: SwarmService[] = []
    for (const seed of seeds) {
        const override = overrides[seed.name] ?? {}
        if (override.removed === true) continue

        const image = override.image ?? seed.image
        const baseline =
            seed.mode === 'global'
                ? placementPreview(nodes, seed.constraints, 'global', 0).perNode.length
                : seed.replicas
        const desired = override.replicas ?? baseline
        const f =
            override.actionAt === undefined ? 1 : Math.min(1, Math.max(0, (now - override.actionAt) / SETTLE_MS))
        const inFlight = override.actionAt !== undefined && f < 1
        const stuck = seed.stuckAt !== null && override.fixed !== true
        const settled = stuck ? Math.min(desired, seed.stuckAt ?? desired) : desired

        let running = settled
        if (inFlight && override.action === 'scale') {
            const from = override.runningAtAction ?? settled
            running = Math.round(from + (settled - from) * f)
        } else if (inFlight) {
            running = desired > 1 && f < 0.85 ? desired - 1 : desired
        }

        let update: UpdateState = 'completed'
        let message = 'Every task runs the current spec.'
        if (inFlight && override.action === 'rollback') {
            update = 'rolling_back'
            message = `Rolling back to ${override.image ?? image}: ${String(Math.round(f * desired))} of ${String(desired)} tasks replaced.`
        } else if (inFlight && override.action === 'update') {
            update = 'updating'
            message = `Updating: ${String(Math.round(f * desired))} of ${String(desired)} tasks replaced.`
        } else if (stuck) {
            update = 'paused'
            message = 'Update paused: a task failed during the monitor period. Roll back, or force an update once it is fixed.'
        } else if (seed.origin === 'containers' && override.action === undefined && override.image === undefined) {
            update = 'none'
            message = 'No update has run since the service was created.'
        }

        const history = [...(override.history ?? []), ...seedHistory(seed)].sort((a, b) =>
            b.at.localeCompare(a.at)
        )
        const lastChange = history.find((entry) => entry.kind !== 'scale')
        const previousImage =
            override.previousImage === undefined ? previousImageOf(image) : override.previousImage

        out.push({
            id: hexId(`svc:${seed.name}`, 25),
            name: seed.name,
            image,
            previousImage,
            mode: seed.mode,
            desired,
            running,
            moving: inFlight,
            update,
            updateMessage: message,
            ports: seed.ports,
            nodes: placementPreview(nodes, seed.constraints, seed.mode, desired).perNode.map((p) => p.node),
            networks: seed.networks,
            constraints: seed.constraints,
            mounts: seed.mounts,
            updateConfig: seed.updateConfig,
            createdAt: new Date(BOOT - (20 + (hash(seed.name) % 40)) * DAY).toISOString(),
            updatedAt: lastChange?.at ?? new Date(BOOT - 2 * DAY).toISOString(),
            history,
            origin: seed.origin,
        })
    }
    return out
}

const TASK_ERRORS = [
    'task: non-zero exit (1)',
    'task: non-zero exit (137): OOM killed',
    'starting container failed: health check failed after 3 retries',
]

/** The tasks of one service: the current ones, then the engine's kept history of past ones. */
export function buildTasks(
    service: SwarmService,
    nodes: readonly PlacementNode[],
    now: number
): SwarmTask[] {
    const placement = placementPreview(nodes, service.constraints, service.mode, service.desired)
    const slots: string[] = []
    for (const entry of placement.perNode) for (let n = 0; n < entry.tasks; n += 1) slots.push(entry.node)
    // Interleave so a replica set reads slot 1 on node A, slot 2 on node B...
    const perNode = placement.perNode.map((entry) => ({ node: entry.node, left: entry.tasks }))
    const ordered: string[] = []
    while (ordered.length < slots.length) {
        for (const entry of perNode) {
            if (entry.left > 0) {
                ordered.push(entry.node)
                entry.left -= 1
            }
        }
    }
    const updatedAt = Date.parse(service.updatedAt)
    const tasks: SwarmTask[] = []
    const wanted = service.mode === 'global' ? ordered.length : service.desired
    for (let index = 0; index < wanted; index += 1) {
        const slot = index + 1
        const node = ordered[index]
        const up = index < service.running
        const random = rng(`task:${service.name}:${String(slot)}`)
        let state = 'running'
        let error: string | null = null
        if (node === undefined) {
            state = 'pending'
            error = `no suitable node (${service.constraints.length > 0 ? `scheduling constraints not satisfied on ${String(nodes.length)} nodes` : 'no schedulable node'})`
        } else if (!up) {
            if (service.moving) state = pick(random, ['preparing', 'starting'])
            else {
                state = pick(random, ['failed', 'rejected'])
                error = pick(random, TASK_ERRORS)
            }
        } else if (service.moving && index === service.running - 1) {
            state = 'starting'
        }
        tasks.push({
            id: hexId(`task:${service.name}:${String(slot)}:${service.image}`, 25),
            serviceName: service.name,
            slot,
            node: node ?? '—',
            image: service.image,
            desiredState: 'running',
            state,
            error,
            createdAt: new Date(Math.min(now - 60_000, updatedAt + slot * 1_000)).toISOString(),
            historic: false,
        })
    }
    const count = Math.min(4, Math.max(1, Math.ceil(wanted / 2)))
    for (let index = 0; index < count; index += 1) {
        const random = rng(`past:${service.name}:${String(index)}`)
        const failed = random() < 0.35
        tasks.push({
            id: hexId(`past:${service.name}:${String(index)}:${service.image}`, 25),
            serviceName: service.name,
            slot: (index % Math.max(1, wanted)) + 1,
            node: ordered[index % Math.max(1, ordered.length)] ?? '—',
            image: service.previousImage ?? service.image,
            desiredState: 'shutdown',
            state: failed ? 'failed' : 'shutdown',
            error: failed ? pick(random, TASK_ERRORS) : null,
            createdAt: new Date(updatedAt - (index + 1) * between(random, 0.4, 3) * HOUR).toISOString(),
            historic: true,
        })
    }
    return tasks
}

const LOG_LINES = [
    'GET /healthz 200 2ms',
    'GET /api/products?limit=24 200 41ms',
    'POST /api/cart 201 63ms',
    'cache hit for session lookup',
    'connection pool: 7 idle, 2 in use',
    'GET /api/orders/9183 200 38ms',
    'job checkout.confirm finished in 214 ms',
    'slow query: SELECT * FROM orders WHERE user_id = $1 (412 ms)',
    'retrying upstream request (attempt 2 of 3)',
    'upstream timed out after 5000 ms',
    'POST /api/payments 502 5012ms',
    'TLS handshake with upstream completed',
]

/** Log lines of every task of a service, merged by time. `tick` advances every 1.5 s. */
export function serviceLogLines(
    service: SwarmService,
    tasks: readonly SwarmTask[],
    tick: number,
    count = 160
): { id: string; at: string; level: 'info' | 'warn' | 'error'; text: string }[] {
    const live = tasks.filter((task) => !task.historic && task.state === 'running')
    if (live.length === 0) return []
    const out: { id: string; at: string; level: 'info' | 'warn' | 'error'; text: string }[] = []
    for (let i = tick - count + 1; i <= tick; i += 1) {
        const random = rng(`log:${service.name}:${String(i)}`)
        const task = live[Math.floor(random() * live.length) % live.length]
        const text = pick(random, LOG_LINES)
        const level = /timed out|502/.test(text) ? 'error' : /slow|retrying/.test(text) ? 'warn' : 'info'
        out.push({
            id: String(i),
            at: new Date(i * 1_500).toISOString(),
            level,
            text: `[${service.name}.${String(task?.slot ?? 1)}@${task?.node ?? 'node'}] ${text}`,
        })
    }
    return out
}

// ─── Networks ───────────────────────────────────────────────────────────────

export interface DockerNetwork {
    id: string
    name: string
    driver: 'overlay' | 'bridge' | 'host'
    scope: 'swarm' | 'local'
    attachable: boolean
    encrypted: boolean
    subnet: string | null
    gateway: string | null
    builtin: boolean
    createdAt: string
}

export interface NetworkAttachment {
    id: string
    network: string
    kind: 'service' | 'container'
    name: string
    ip: string
    /** The service's virtual IP (services) or the container's own address. */
    detail: string
}

export const networkStore = createStore<{
    rev: number
    created: DockerNetwork[]
    removed: string[]
    disconnected: string[]
}>(() => ({ rev: 0, created: [], removed: [], disconnected: [] }))

const BUILTIN: DockerNetwork[] = [
    {
        id: hexId('net:bridge', 25),
        name: 'bridge',
        driver: 'bridge',
        scope: 'local',
        attachable: false,
        encrypted: false,
        subnet: '172.17.0.0/16',
        gateway: '172.17.0.1',
        builtin: true,
        createdAt: new Date(BOOT - 90 * DAY).toISOString(),
    },
    {
        id: hexId('net:host', 25),
        name: 'host',
        driver: 'host',
        scope: 'local',
        attachable: false,
        encrypted: false,
        subnet: null,
        gateway: null,
        builtin: true,
        createdAt: new Date(BOOT - 90 * DAY).toISOString(),
    },
    {
        id: hexId('net:ingress', 25),
        name: 'ingress',
        driver: 'overlay',
        scope: 'swarm',
        attachable: false,
        encrypted: false,
        subnet: '10.0.0.0/24',
        gateway: '10.0.0.1',
        builtin: true,
        createdAt: new Date(BOOT - 60 * DAY).toISOString(),
    },
    {
        id: hexId('net:deployer_edge', 25),
        name: 'deployer_edge',
        driver: 'overlay',
        scope: 'swarm',
        attachable: true,
        encrypted: true,
        subnet: '10.20.0.0/24',
        gateway: '10.20.0.1',
        builtin: false,
        createdAt: new Date(BOOT - 60 * DAY).toISOString(),
    },
]

/** Networks the services ask for that are not built in get an overlay of their own. */
export function baseNetworks(services: readonly { networks: readonly string[] }[]): DockerNetwork[] {
    const known = new Set(BUILTIN.map((network) => network.name))
    const extra = [...new Set(services.flatMap((service) => service.networks))]
        .filter((name) => !known.has(name))
        .sort()
    return [
        ...BUILTIN,
        ...extra.map((name, index): DockerNetwork => {
            const subnet = `10.${String(30 + index)}.0.0/24`
            return {
                id: hexId(`net:${name}`, 25),
                name,
                driver: 'overlay',
                scope: 'swarm',
                attachable: false,
                encrypted: false,
                subnet,
                gateway: defaultGateway(parseCidr(subnet) ?? { address: 0, prefix: 0, network: 0, broadcast: 0 }),
                builtin: false,
                createdAt: new Date(BOOT - (10 + index * 3) * DAY).toISOString(),
            }
        }),
    ]
}

function ipIn(network: DockerNetwork, seed: string): string {
    const cidr = network.subnet === null ? null : parseCidr(network.subnet)
    if (!cidr) return '—'
    const span = Math.max(4, cidr.broadcast - cidr.network - 3)
    const ip = cidr.network + 2 + (hash(`${network.name}:${seed}`) % span)
    return cidrContains(cidr, ip) ? formatIp(ip) : '—'
}

export function baseAttachments(
    networks: readonly DockerNetwork[],
    services: readonly { name: string; networks: readonly string[]; ports: readonly string[] }[],
    containerNames: readonly string[]
): NetworkAttachment[] {
    const out: NetworkAttachment[] = []
    const byName = new Map(networks.map((network) => [network.name, network]))
    for (const service of services) {
        const names = new Set(service.networks)
        if (service.ports.length > 0) names.add('ingress')
        for (const name of names) {
            const network = byName.get(name)
            if (!network) continue
            out.push({
                id: `${network.name}:svc:${service.name}`,
                network: network.name,
                kind: 'service',
                name: service.name,
                ip: ipIn(network, service.name),
                detail: 'Virtual IP',
            })
        }
    }
    const bridge = byName.get('bridge')
    if (bridge) {
        for (const name of containerNames.slice(0, 3)) {
            out.push({
                id: `bridge:ctr:${name}`,
                network: 'bridge',
                kind: 'container',
                name,
                ip: ipIn(bridge, name),
                detail: 'Container',
            })
        }
    }
    return out
}

// ─── Events ─────────────────────────────────────────────────────────────────

const EVENT_ACTIONS: Record<(typeof EVENT_TYPES)[number], string[]> = {
    container: ['start', 'die', 'kill', 'stop', 'create', 'destroy', 'health_status: healthy', 'exec_start', 'restart', 'oom'],
    image: ['pull', 'tag', 'untag', 'delete', 'push'],
    network: ['create', 'connect', 'disconnect', 'destroy'],
    volume: ['create', 'mount', 'unmount', 'destroy'],
    service: ['create', 'update', 'remove'],
    node: ['update', 'create', 'remove'],
}

const TYPE_WEIGHT: (typeof EVENT_TYPES)[number][] = [
    'container',
    'container',
    'container',
    'container',
    'container',
    'image',
    'image',
    'network',
    'volume',
    'service',
    'node',
]

const SAMPLE_ACTORS = ['shop-api.1', 'shop-web.2', 'shop-worker.1', 'redis-cache.1', 'edge-proxy', 'node-exporter']

export interface EventContext {
    nodes: readonly string[]
    containers: readonly string[]
    images: readonly string[]
    services: readonly string[]
}

/** The `index`-th event of the stream. Pure: the same index gives the same event. */
export function eventAt(index: number, atMs: number, context: EventContext): EngineEventLike {
    const random = rng(`event:${String(index)}`)
    const type = pick(random, TYPE_WEIGHT)
    const action = pick(random, EVENT_ACTIONS[type])
    const nodes = context.nodes.length > 0 ? context.nodes : SAMPLE_NODES.map((n) => n.name)
    const node = pick(random, nodes)
    const containers = context.containers.length > 0 ? context.containers : SAMPLE_ACTORS
    const images = context.images.length > 0 ? context.images : ['redis:7.4-alpine', 'traefik:v3.1.4', 'ghcr.io/acme/shop-api:2.14.0']
    const services = context.services.length > 0 ? context.services : SAMPLE_SEEDS.map((s) => s.name)
    const attributes: Record<string, string> = {}
    let name: string
    switch (type) {
        case 'container':
            name = pick(random, containers)
            attributes['image'] = pick(random, images)
            if (action === 'die') attributes['exitCode'] = pick(random, ['0', '1', '137', '143'])
            if (action === 'kill') attributes['signal'] = pick(random, ['9', '15'])
            break
        case 'image':
            name = pick(random, images)
            break
        case 'network':
            name = pick(random, ['deployer_edge', 'shop', 'ingress', 'bridge'])
            attributes['type'] = name === 'bridge' ? 'bridge' : 'overlay'
            break
        case 'volume':
            name = pick(random, ['shop_uploads', 'redis_data', 'pg_data'])
            attributes['driver'] = 'local'
            break
        case 'service':
            name = pick(random, services)
            if (action === 'update') attributes['updatedstate.new'] = pick(random, ['updating', 'completed'])
            break
        case 'node':
            name = node
            if (action === 'update') attributes['availability.new'] = pick(random, ['active', 'drain', 'pause'])
            break
    }
    return {
        id: `evt-${String(index)}`,
        at: new Date(atMs).toISOString(),
        node,
        type,
        action,
        actor: { id: hexId(`actor:${type}:${name}`, 64), name },
        attributes,
    }
}

// ─── Image scans ────────────────────────────────────────────────────────────

export interface Vulnerability {
    id: string
    cve: string
    severity: Severity
    packageName: string
    installed: string
    fixedIn: string | null
    title: string
}

export interface ImageLayer {
    index: number
    command: string
    sizeBytes: number
}

const PACKAGES = ['openssl', 'zlib', 'libcurl', 'busybox', 'glibc', 'musl', 'nghttp2', 'expat', 'sqlite-libs', 'libxml2', 'ncurses', 'tar', 'libgcrypt', 'krb5-libs']
const TITLES = [
    'Buffer over-read when parsing crafted input',
    'Denial of service through unbounded memory growth',
    'Improper certificate validation in a fallback path',
    'Out-of-bounds write in a decompression routine',
    'Path traversal while extracting an archive',
    'Use after free in a connection teardown',
]

export const scanStore = createStore<{ rev: number; scannedAt: Record<string, number> }>(() => ({
    rev: 0,
    scannedAt: {},
}))

export function scanFor(imageId: string): { vulnerabilities: Vulnerability[]; layers: ImageLayer[] } {
    const random = rng(`scan:${imageId}`)
    const total = int(random, 6, 22)
    const vulnerabilities: Vulnerability[] = []
    for (let index = 0; index < total; index += 1) {
        const roll = random()
        const severity: Severity = roll < 0.08 ? 'critical' : roll < 0.3 ? 'high' : roll < 0.7 ? 'medium' : 'low'
        const packageName = pick(random, PACKAGES)
        const major = int(random, 1, 3)
        const minor = int(random, 0, 24)
        const patch = int(random, 0, 9)
        const fixed = random() < 0.72
        const cve = `CVE-${String(int(random, 2022, 2026))}-${String(int(random, 1000, 49999)).padStart(5, '0')}`
        vulnerabilities.push({
            id: `${cve}:${packageName}`,
            cve,
            severity,
            packageName,
            installed: `${String(major)}.${String(minor)}.${String(patch)}`,
            fixedIn: fixed ? `${String(major)}.${String(minor)}.${String(patch + int(random, 1, 3))}` : null,
            title: pick(random, TITLES),
        })
    }
    const commands = [
        'ADD alpine-minirootfs.tar.gz /',
        'RUN apk add --no-cache ca-certificates tzdata',
        'WORKDIR /app',
        'COPY package.json bun.lock ./',
        'RUN bun install --frozen-lockfile --production',
        'COPY . .',
        'ENV NODE_ENV=production',
        'USER app',
        'EXPOSE 3000',
        'CMD ["bun", "run", "start"]',
    ]
    const layers = commands.map((command, index): ImageLayer => ({
        index,
        command,
        sizeBytes: command.startsWith('ADD')
            ? int(random, 3_000_000, 8_000_000)
            : /^(ENV|USER|EXPOSE|CMD|WORKDIR)/.test(command)
              ? 0
              : int(random, 200_000, 60_000_000),
    }))
    return {
        vulnerabilities: vulnerabilities.sort(
            (a, b) => severityRank(a.severity) - severityRank(b.severity) || a.cve.localeCompare(b.cve)
        ),
        layers,
    }
}

/** Anchor for "scanned 3 hours ago" until the user scans again. */
export function defaultScannedAt(imageId: string): number {
    return BOOT - (1 + (hash(imageId) % 36)) * HOUR
}
