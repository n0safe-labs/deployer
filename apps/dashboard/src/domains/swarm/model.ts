import type { Tone } from '@deployer/ui/dashboard'

/**
 * Pure rules for the swarm screens (services, networks, events, image scans): CIDR handling,
 * replica progress, placement, event filtering. No React, no clock, so every rule has a spec.
 */

// ─── IPv4 and CIDR ──────────────────────────────────────────────────────────

export interface Cidr {
    /** The address as typed, as an unsigned 32-bit integer. */
    address: number
    prefix: number
    /** First address of the block. */
    network: number
    /** Last address of the block. */
    broadcast: number
}

/** `10.0.0.1` to an unsigned integer; null when it is not four 0..255 parts. */
export function parseIp(text: string): number | null {
    const parts = text.trim().split('.')
    if (parts.length !== 4) return null
    let value = 0
    for (const part of parts) {
        if (!/^\d{1,3}$/.test(part)) return null
        const octet = Number(part)
        if (octet > 255) return null
        value = value * 256 + octet
    }
    return value
}

export function formatIp(value: number): string {
    return [
        value >>> 24,
        (value >>> 16) & 255,
        (value >>> 8) & 255,
        value & 255,
    ].join('.')
}

/** `10.0.0.0/24` to its block; null when malformed. IPv4 only, prefix 0..32. */
export function parseCidr(text: string): Cidr | null {
    const match = /^\s*([^/\s]+)\/(\d{1,2})\s*$/.exec(text)
    if (!match) return null
    const address = parseIp(match[1] ?? '')
    const prefix = Number(match[2])
    if (address === null || prefix > 32) return null
    const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0
    const network = (address & mask) >>> 0
    const broadcast = (network | (~mask >>> 0)) >>> 0
    return { address, prefix, network, broadcast }
}

export function cidrsOverlap(a: Cidr, b: Cidr): boolean {
    return a.network <= b.broadcast && b.network <= a.broadcast
}

export function cidrContains(cidr: Cidr, ip: number): boolean {
    return ip >= cidr.network && ip <= cidr.broadcast
}

/** Addresses a container can use: the block minus network, broadcast and the gateway. */
export function usableHosts(cidr: Cidr): number {
    const size = cidr.broadcast - cidr.network + 1
    return Math.max(0, size - 3)
}

/** The conventional gateway: the first address after the network address. */
export function defaultGateway(cidr: Cidr): string {
    return formatIp(cidr.network + 1)
}

/**
 * What is wrong with a subnet typed into the create form, in words that say what to do; null when
 * it is acceptable. `existing` are the subnets already in use: a new one must not overlap them.
 */
export function validateSubnet(
    text: string,
    existing: readonly { name: string; subnet: string | null }[] = []
): string | null {
    if (text.trim() === '') return null
    const cidr = parseCidr(text)
    if (!cidr)
        return 'Enter a subnet like 10.30.0.0/24: four numbers up to 255, a slash, then the prefix length.'
    if (cidr.prefix < 8 || cidr.prefix > 29) {
        return 'Use a prefix between /8 and /29. Smaller blocks leave no room for containers.'
    }
    if (cidr.address !== cidr.network) {
        return `Start the subnet at its network address: ${formatIp(cidr.network)}/${String(cidr.prefix)}.`
    }
    for (const other of existing) {
        if (other.subnet === null) continue
        const parsed = parseCidr(other.subnet)
        if (parsed && cidrsOverlap(cidr, parsed)) {
            return `This overlaps ${other.name} (${other.subnet}). Pick a block it does not use.`
        }
    }
    return null
}

/** Network names follow the engine: letters, digits, underscore, dot and dash, starting alphanumeric. */
export function validateNetworkName(
    name: string,
    existing: readonly string[]
): string | null {
    const trimmed = name.trim()
    if (trimmed === '') return 'Enter a network name.'
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{1,63}$/.test(trimmed)) {
        return 'Use 2 to 64 letters, numbers, dots, dashes or underscores, starting with a letter or number.'
    }
    if (existing.includes(trimmed))
        return `A network named ${trimmed} already exists.`
    return null
}

// ─── Services ───────────────────────────────────────────────────────────────

export type UpdateState =
    'updating' | 'rolling_back' | 'completed' | 'paused' | 'none'

/** Replicas running as a percentage of those wanted. A service wanting none is complete. */
export function replicaPercent(running: number, desired: number): number {
    if (desired <= 0) return 100
    return Math.min(100, Math.max(0, Math.round((running / desired) * 100)))
}

/** The tone of the replica bar: orange only while the numbers are moving toward the goal. */
export function replicaTone(
    running: number,
    desired: number,
    update: UpdateState
): Tone {
    if (update === 'updating' || update === 'rolling_back') return 'motion'
    if (desired > 0 && running === 0) return 'fault'
    if (running < desired) return 'fault'
    return 'live'
}

export function updateMark(state: UpdateState): { tone: Tone; word: string } {
    switch (state) {
        case 'updating':
            return { tone: 'motion', word: 'Updating' }
        case 'rolling_back':
            return { tone: 'motion', word: 'Rolling back' }
        case 'paused':
            return { tone: 'fault', word: 'Update paused' }
        case 'completed':
            return { tone: 'live', word: 'Update completed' }
        case 'none':
            return { tone: 'idle', word: 'No update' }
    }
}

export type TaskState =
    | 'new'
    | 'pending'
    | 'assigned'
    | 'accepted'
    | 'preparing'
    | 'starting'
    | 'running'
    | 'complete'
    | 'shutdown'
    | 'failed'
    | 'rejected'

export function taskMark(state: string): { tone: Tone; word: string } {
    switch (state) {
        case 'running':
            return { tone: 'live', word: 'Running' }
        case 'new':
        case 'pending':
        case 'assigned':
        case 'accepted':
        case 'preparing':
        case 'starting':
            return {
                tone: 'motion',
                word: state.charAt(0).toUpperCase() + state.slice(1),
            }
        case 'failed':
        case 'rejected':
            return {
                tone: 'fault',
                word: state.charAt(0).toUpperCase() + state.slice(1),
            }
        case 'complete':
        case 'shutdown':
            return {
                tone: 'idle',
                word: state.charAt(0).toUpperCase() + state.slice(1),
            }
        default:
            return { tone: 'idle', word: state === '' ? 'Unknown' : state }
    }
}

// ─── Placement ──────────────────────────────────────────────────────────────

export interface PlacementNode {
    name: string
    role: 'manager' | 'worker' | 'none' | null
    labels: Readonly<Record<string, string>>
    /** Drained, paused, offline and unregistered nodes take no new tasks. */
    schedulable: boolean
}

export interface Constraint {
    key: string
    operator: '==' | '!='
    value: string
}

/** `node.role==worker`, `node.labels.zone!=eu`, `node.hostname==a`; null when it is not one. */
export function parseConstraint(text: string): Constraint | null {
    const match = /^\s*([\w.-]+)\s*(==|!=)\s*(\S.*?)\s*$/.exec(text)
    if (!match) return null
    return {
        key: match[1] ?? '',
        operator: match[2] === '!=' ? '!=' : '==',
        value: match[3] ?? '',
    }
}

export function nodeMatches(
    node: PlacementNode,
    constraint: Constraint
): boolean {
    let actual: string | undefined
    if (constraint.key === 'node.role') actual = node.role ?? undefined
    else if (
        constraint.key === 'node.hostname' ||
        constraint.key === 'node.name'
    )
        actual = node.name
    else if (constraint.key.startsWith('node.labels.')) {
        actual = node.labels[constraint.key.slice('node.labels.'.length)]
    }
    const equal = actual === constraint.value
    return constraint.operator === '==' ? equal : !equal
}

export function eligibleNodes(
    nodes: readonly PlacementNode[],
    constraints: readonly string[]
): PlacementNode[] {
    const parsed = constraints
        .map(parseConstraint)
        .filter((c): c is Constraint => c !== null)
    return nodes.filter(
        (node) =>
            node.schedulable &&
            parsed.every((constraint) => nodeMatches(node, constraint))
    )
}

export interface Placement {
    /** Tasks per node name, in node order; nodes that get none are omitted. */
    perNode: { node: string; tasks: number }[]
    /** Tasks that no node can take (no eligible node). */
    unplaced: number
}

/**
 * Where `replicas` tasks land: swarm's default spread, one at a time on the node with the fewest
 * tasks of this service (ties go to the earlier node). A global service puts one on each eligible node.
 */
export function placementPreview(
    nodes: readonly PlacementNode[],
    constraints: readonly string[],
    mode: 'replicated' | 'global',
    replicas: number
): Placement {
    const eligible = eligibleNodes(nodes, constraints)
    if (eligible.length === 0)
        return {
            perNode: [],
            unplaced: mode === 'global' ? 0 : Math.max(0, replicas),
        }
    if (mode === 'global') {
        return {
            perNode: eligible.map((node) => ({ node: node.name, tasks: 1 })),
            unplaced: 0,
        }
    }
    const counts = new Map<string, number>(
        eligible.map((node) => [node.name, 0])
    )
    for (let index = 0; index < Math.max(0, replicas); index += 1) {
        let best = eligible[0]
        let bestCount = Infinity
        for (const node of eligible) {
            const count = counts.get(node.name) ?? 0
            if (count < bestCount) {
                best = node
                bestCount = count
            }
        }
        if (best) counts.set(best.name, (counts.get(best.name) ?? 0) + 1)
    }
    return {
        perNode: eligible
            .map((node) => ({
                node: node.name,
                tasks: counts.get(node.name) ?? 0,
            }))
            .filter((entry) => entry.tasks > 0),
        unplaced: 0,
    }
}

/** A replica count typed into the scale form: whole, 0..max. Null when it is not acceptable. */
export function parseReplicas(text: string, max = 100): number | null {
    if (!/^\d{1,4}$/.test(text.trim())) return null
    const value = Number(text)
    return value <= max ? value : null
}

// ─── Events ─────────────────────────────────────────────────────────────────

export const EVENT_TYPES = [
    'container',
    'image',
    'network',
    'volume',
    'daemon',
    'service',
    'node',
    'task',
    'secret',
    'config',
    'builder',
    'unknown',
] as const
export type EventType = (typeof EVENT_TYPES)[number]

export interface EngineEventLike {
    id: string
    at: string
    node: string
    type: string
    action: string
    actor: { id: string; name: string }
    attributes: Readonly<Record<string, string>>
}

export interface EventFilter {
    /** Empty means every type. */
    types: readonly string[]
    /** Empty means every node. */
    nodes: readonly string[]
    query: string
}

export function filterEvents<T extends EngineEventLike>(
    events: readonly T[],
    filter: EventFilter
): T[] {
    const needle = filter.query.trim().toLowerCase()
    return events.filter((event) => {
        if (filter.types.length > 0 && !filter.types.includes(event.type))
            return false
        if (filter.nodes.length > 0 && !filter.nodes.includes(event.node))
            return false
        if (needle === '') return true
        const haystack = [
            event.type,
            event.action,
            event.node,
            event.actor.name,
            event.actor.id,
            ...Object.values(event.attributes),
        ]
        return haystack.some((value) => value.toLowerCase().includes(needle))
    })
}

/** Toggle one value in a multi-select list, keeping the original order of `all`. */
export function toggleValue(
    selected: readonly string[],
    value: string,
    all: readonly string[]
): string[] {
    const next = new Set(selected)
    if (next.has(value)) next.delete(value)
    else next.add(value)
    return all.filter((item) => next.has(item))
}

/** The summary on a filter button: "All types", "Container", "3 types". */
export function filterSummary(
    selected: readonly string[],
    noun: string
): string {
    if (selected.length === 0) return `All ${noun}s`
    if (selected.length === 1) return selected[0] ?? `All ${noun}s`
    return `${String(selected.length)} ${noun}s`
}

/** The Docker `events` JSON shape for one event, for the detail sheet and the export. */
export function rawEvent(event: EngineEventLike): Record<string, unknown> {
    const ms = Date.parse(event.at)
    return {
        Type: event.type,
        Action: event.action,
        Actor: {
            ID: event.actor.id,
            Attributes: { name: event.actor.name, ...event.attributes },
        },
        scope:
            event.type === 'service' || event.type === 'node'
                ? 'swarm'
                : 'local',
        time: Number.isNaN(ms) ? 0 : Math.floor(ms / 1000),
        timeNano: Number.isNaN(ms) ? 0 : ms * 1_000_000,
        node: event.node,
    }
}

export function eventsToJson(events: readonly EngineEventLike[]): string {
    return JSON.stringify(events.map(rawEvent), null, 2)
}

// ─── Vulnerabilities ────────────────────────────────────────────────────────

export const SEVERITIES = ['critical', 'high', 'medium', 'low'] as const
export type Severity = (typeof SEVERITIES)[number]

export function countBySeverity(
    vulnerabilities: readonly { severity: Severity }[]
): Record<Severity, number> {
    const counts: Record<Severity, number> = {
        critical: 0,
        high: 0,
        medium: 0,
        low: 0,
    }
    for (const vulnerability of vulnerabilities)
        counts[vulnerability.severity] += 1
    return counts
}

export type ScannerOutcomeLike = {
    scanner: string
    status: string
    error: string | null
}

/** A clean claim needs a real vulnerability scanner (Trivy or Grype) to have completed; Dive is layers only. */
export function vulnerabilityScannerCompleted(
    results: readonly ScannerOutcomeLike[]
): boolean {
    return results.some(
        (result) => result.scanner !== 'dive' && result.status === 'completed'
    )
}

export function incompleteVulnerabilityScanners(
    results: readonly ScannerOutcomeLike[]
): ScannerOutcomeLike[] {
    return results.filter(
        (result) => result.scanner !== 'dive' && result.status !== 'completed'
    )
}

export function scannerOutcomeLine(
    results: readonly ScannerOutcomeLike[]
): string {
    return results
        .map(
            (result) =>
                `${result.scanner} ${result.status}${result.error === null ? '' : ` — ${result.error}`}`
        )
        .join(' · ')
}

export function severityMark(severity: Severity): { tone: Tone; word: string } {
    switch (severity) {
        case 'critical':
            return { tone: 'fault', word: 'Critical' }
        case 'high':
            return { tone: 'fault', word: 'High' }
        case 'medium':
            return { tone: 'idle', word: 'Medium' }
        case 'low':
            return { tone: 'idle', word: 'Low' }
    }
}
