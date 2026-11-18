import type { DockerContainer, DockerImage } from '@deployer/contracts-entities'

import type {
    ContainerAction,
    ContainerListQuery,
    ContainerRow,
    ContainerSortKey,
} from '../_models/container-list.model'

const RUNNING_STATES: ReadonlySet<string> = new Set([
    'running',
    'restarting',
    'paused',
])

/** Running, restarting or paused: the container still holds a live process. */
export function isLive(row: Pick<ContainerRow, 'status'>): boolean {
    return RUNNING_STATES.has(row.status)
}

export function isUnhealthy(
    row: Pick<ContainerRow, 'status' | 'health'>
): boolean {
    return (
        row.status === 'dead' ||
        row.status === 'exited' ||
        row.health === 'unhealthy'
    )
}

export function fallbackImageRef(imageId: string | null): string {
    if (!imageId) return 'unknown image'
    if (imageId.startsWith('sha256:')) return `sha256:${imageId.slice(7, 19)}`
    return imageId.slice(0, 18)
}

export function imageRef(
    image: Pick<DockerImage, 'registry' | 'repository' | 'tag'>
): string {
    return `${image.registry}/${image.repository}${image.tag ? `:${image.tag}` : ''}`
}

export function formatPorts(ports: DockerContainer['ports']): string[] {
    return ports.map((port) => {
        const container = `${String(port.containerPort)}/${port.protocol}`
        return port.hostPort === null
            ? container
            : `${String(port.hostPort)}→${container}`
    })
}

export function toContainerRow(
    container: DockerContainer,
    imageRefById: ReadonlyMap<string, string> = new Map()
): ContainerRow {
    const image = container.imageId
        ? imageRefById.get(container.imageId)
        : undefined
    return {
        id: container.id,
        name: container.name,
        image:
            image ?? container.managedImageRef ?? fallbackImageRef(container.imageId),
        imageId: container.imageId,
        status: container.status,
        health: container.health,
        environment: container.environment,
        managedBy: container.managedBy,
        managedDeploymentId: container.managedDeploymentId,
        restartCount: container.restartCount,
        startedAt: container.startedAt,
        cpuPercent: container.cpuPercent,
        memoryPercent: container.memoryPercent,
        ports: formatPorts(container.ports),
        updatedAt: container.updatedAt,
    }
}

/**
 * Overlay the latest live metric reading on the rows it describes. Only a live
 * container can have current CPU/memory: a stopped one keeps a snapshot that
 * would read as a current figure, so its live columns stay empty. A container
 * the writer has not reported keeps `null`, never `0`.
 */
export function applyLiveMetrics(
    rows: readonly ContainerRow[],
    latest: ReadonlyMap<string, { cpu: number; memory: number }>
): ContainerRow[] {
    if (latest.size === 0) return [...rows]
    return rows.map((row) => {
        const reading = isLive(row) ? latest.get(row.id) : undefined
        if (!reading) return row
        return {
            ...row,
            cpuPercent: reading.cpu,
            memoryPercent: reading.memory,
        }
    })
}

export interface Attention {
    /** 0 is worst; ties fall back to the most recently updated row. */
    rank: number
    /** Why the row needs a look, or null when nothing does. */
    reason: string | null
}

/**
 * The attention ladder: dead, unhealthy, restart loop, a managed deployment
 * container that is down, then merely idle states. It is the default sort, so
 * an unhealthy row always precedes a more recently updated healthy one.
 */
export function attentionOf(row: Pick<ContainerRow, 'status' | 'health' | 'managedBy'>): Attention {
    if (row.status === 'dead') return { rank: 0, reason: 'Dead' }
    if (row.health === 'unhealthy') return { rank: 1, reason: 'Unhealthy' }
    if (row.status === 'restarting') return { rank: 2, reason: 'Restart loop' }
    if (row.status === 'exited' && row.managedBy === 'deployment_service')
        return { rank: 3, reason: 'Deployment container is stopped' }
    if (row.status === 'exited') return { rank: 4, reason: 'Stopped' }
    if (row.status === 'paused') return { rank: 5, reason: 'Paused' }
    if (row.status === 'unknown') return { rank: 6, reason: 'State unknown' }
    if (row.health === 'starting') return { rank: 7, reason: 'Health check starting' }
    if (row.status === 'created') return { rank: 8, reason: 'Never started' }
    return { rank: 9, reason: null }
}

type FilterQuery = Pick<
    ContainerListQuery,
    'q' | 'status' | 'env' | 'ownership' | 'attention'
>

export function filterContainerRows(
    rows: readonly ContainerRow[],
    query: FilterQuery
): ContainerRow[] {
    const needle = query.q.trim().toLowerCase()
    return rows.filter((row) => {
        if (query.attention && !isUnhealthy(row)) return false
        if (query.status !== '' && row.status !== query.status) return false
        if (query.env !== '' && row.environment !== query.env) return false
        if (query.ownership !== '' && row.managedBy !== query.ownership)
            return false
        if (!needle) return true
        return (
            row.name.toLowerCase().includes(needle) ||
            row.image.toLowerCase().includes(needle) ||
            row.id.toLowerCase().includes(needle) ||
            row.status.toLowerCase().includes(needle)
        )
    })
}

export function hasActiveFilters(query: FilterQuery): boolean {
    return (
        query.q.trim() !== '' ||
        query.status !== '' ||
        query.env !== '' ||
        query.ownership !== '' ||
        query.attention
    )
}

const SORTERS: Record<ContainerSortKey, (row: ContainerRow) => string | number> = {
    attention: (row) => attentionOf(row).rank,
    name: (row) => row.name.toLowerCase(),
    state: (row) => row.status,
    age: (row) => new Date(row.updatedAt).getTime(),
    resources: (row) => row.cpuPercent ?? 0,
}

function compareValues(left: string | number, right: string | number): number {
    if (typeof left === 'number' && typeof right === 'number')
        return left - right
    return String(left).localeCompare(String(right))
}

/**
 * Sort one page's rows. Unknown resource figures sort last in both directions:
 * a missing reading is not a low reading.
 */
export function sortContainerRows(
    rows: readonly ContainerRow[],
    key: ContainerSortKey,
    direction: 'asc' | 'desc'
): ContainerRow[] {
    const sorter = SORTERS[key]
    const factor = direction === 'asc' ? 1 : -1
    return [...rows].sort((a, b) => {
        if (key === 'resources') {
            if (a.cpuPercent === null && b.cpuPercent !== null) return 1
            if (b.cpuPercent === null && a.cpuPercent !== null) return -1
        }
        const left = sorter(a)
        const right = sorter(b)
        const comparison = compareValues(left, right)
        if (comparison !== 0) return comparison * factor
        return Date.parse(b.updatedAt) - Date.parse(a.updatedAt)
    })
}

export function pageOf(
    rows: readonly ContainerRow[],
    page: number,
    pageSize: number
): ContainerRow[] {
    const start = (Math.max(1, page) - 1) * pageSize
    return rows.slice(start, start + pageSize)
}

/** Which of `rows` an action can actually apply to (Stop skips stopped containers, Start skips running ones). */
export function actionTargets(
    action: ContainerAction,
    rows: readonly ContainerRow[]
): ContainerRow[] {
    switch (action) {
        case 'start':
            return rows.filter((row) => !isLive(row))
        case 'stop':
        case 'restart':
        case 'kill':
            return rows.filter(isLive)
        case 'pause':
            return rows.filter((row) => row.status === 'running')
        case 'unpause':
            return rows.filter((row) => row.status === 'paused')
        case 'remove':
            return [...rows]
    }
}

export interface ContainerSummary {
    total: number
    running: number
    stopped: number
    unhealthy: number
}

export function summarizeContainers(
    rows: readonly ContainerRow[]
): ContainerSummary {
    let running = 0
    let stopped = 0
    let unhealthy = 0
    for (const row of rows) {
        if (row.status === 'running') running += 1
        else if (!isLive(row)) stopped += 1
        if (row.health === 'unhealthy') unhealthy += 1
    }
    return { total: rows.length, running, stopped, unhealthy }
}
