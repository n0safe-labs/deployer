import type { LogsExplorerLine } from '@deployer/bff-contracts/modules/logs'

/**
 * The windows the explorer offers.
 *
 * The runtime enforces the configured retention policy; these are the windows
 * the screen offers.
 */
export const LOG_RANGES = [
    { value: '15m', label: '15 min', ms: 15 * 60_000 },
    { value: '1h', label: '1 hour', ms: 60 * 60_000 },
    { value: '6h', label: '6 hours', ms: 6 * 60 * 60_000 },
    { value: '24h', label: '24 hours', ms: 24 * 60 * 60_000 },
    { value: '7d', label: '7 days', ms: 7 * 24 * 60 * 60_000 },
] as const

export type LogRange = (typeof LOG_RANGES)[number]['value']

export const LOG_RANGE_VALUES = LOG_RANGES.map((entry) => entry.value)

export function logRangeLabel(range: LogRange): string {
    return LOG_RANGES.find((entry) => entry.value === range)?.label ?? range
}

/** The start of a relative window; `undefined` when the window is unknown. */
export function logRangeSince(range: LogRange, now = new Date()): Date {
    const entry = LOG_RANGES.find((candidate) => candidate.value === range)
    return new Date(now.getTime() - (entry?.ms ?? 24 * 60 * 60_000))
}

/** The epoch the runtime uses for "retention is off". */
const NO_RETENTION = new Date(0).getTime()

/**
 * What the store's retention answer means, without inventing a window.
 *
 * The runtime reports the start of the window it keeps (epoch when pruning by age
 * is off). An unread store, an unseen service list or a missing field is unknown,
 * never "history starts now".
 */
export function logRetentionLabel(input: {
    readonly retentionFrom: string | undefined
    readonly storeRead: boolean
    readonly hasServices: boolean
}): string {
    if (
        input.retentionFrom === undefined ||
        !input.storeRead ||
        !input.hasServices
    ) {
        return 'Retention window unknown — the store did not answer.'
    }
    const from = new Date(input.retentionFrom)
    if (Number.isNaN(from.getTime())) {
        return 'Retention window unknown — the store did not answer.'
    }
    if (from.getTime() === NO_RETENTION) {
        return 'Retention is off; the store is not pruning by age.'
    }
    return `History kept from ${from.toLocaleDateString()}`
}

/** One log line as the viewer renders it: the service and replica are part of the text. */
export function logLineText(line: LogsExplorerLine): string {
    const source = line.serviceName ?? line.serviceId ?? 'unknown service'
    return `[${source}/${line.containerName}] ${line.message}`
}

/** A screen-readable clock: the date is included because a window can span days. */
export function logClock(at: string): string {
    const date = new Date(at)
    if (Number.isNaN(date.getTime())) return at
    const pad = (value: number, size = 2) => String(value).padStart(size, '0')
    const year = String(date.getFullYear())
    return `${year}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}`
}

export function logLinesToText(lines: readonly LogsExplorerLine[]): string {
    return `${lines
        .map(
            (line) =>
                `${line.occurredAt} ${line.level.toUpperCase().padEnd(5)} ${line.serviceName ?? line.serviceId ?? 'unknown'} ${line.containerName} ${line.stream} ${line.message}`
        )
        .join('\n')}\n`
}

// ── Saved views ──────────────────────────────────────────────────────────────

/**
 * A named combination of search, filters and window.
 *
 * These live in this browser only (localStorage): the platform has no per-user
 * saved-view table yet, and a screen that silently wrote one to the shared audit
 * store would be the wrong home for a UI preference.
 */
export interface SavedLogView {
    name: string
    projectId: string
    serviceIds: string[]
    environment: string
    deploymentId: string
    levels: string
    streams: string
    search: string
    range: LogRange
}

function isRange(value: unknown): value is LogRange {
    return (
        typeof value === 'string' &&
        (LOG_RANGE_VALUES as readonly string[]).includes(value)
    )
}

function listOf(value: unknown): string[] {
    if (Array.isArray(value)) {
        return value.filter(
            (entry): entry is string => typeof entry === 'string'
        )
    }
    if (typeof value === 'string' && value !== '') return value.split(',')
    return []
}

/** Parse what localStorage holds; anything malformed is dropped rather than thrown. */
export function parseSavedLogViews(raw: string | null): SavedLogView[] {
    if (raw === null) return []
    let data: unknown
    try {
        data = JSON.parse(raw)
    } catch {
        return []
    }
    if (!Array.isArray(data)) return []
    const views: SavedLogView[] = []
    for (const item of data) {
        if (typeof item !== 'object' || item === null) continue
        const value = item as Record<string, unknown>
        if (typeof value.name !== 'string' || value.name.trim() === '') continue
        views.push({
            name: value.name.trim(),
            projectId:
                typeof value.projectId === 'string' ? value.projectId : '',
            serviceIds: listOf(value.serviceIds),
            environment:
                typeof value.environment === 'string' ? value.environment : '',
            deploymentId:
                typeof value.deploymentId === 'string'
                    ? value.deploymentId
                    : '',
            levels: typeof value.levels === 'string' ? value.levels : '',
            streams: typeof value.streams === 'string' ? value.streams : '',
            search: typeof value.search === 'string' ? value.search : '',
            range: isRange(value.range) ? value.range : '24h',
        })
    }
    return views
}

/** Add a view, replacing one with the same name (case-insensitive). */
export function upsertLogView(
    views: readonly SavedLogView[],
    view: SavedLogView
): SavedLogView[] {
    const name = view.name.trim()
    const rest = views.filter(
        (entry) => entry.name.toLowerCase() !== name.toLowerCase()
    )
    return [...rest, { ...view, name }]
}

/** The screen's filter state, as the explorer query expects it. */
export function explorerQuery(input: {
    projectId: string
    serviceIds: readonly string[]
    environment: string
    deploymentId: string
    levels: readonly ('info' | 'warn' | 'error')[]
    streams: readonly ('stdout' | 'stderr')[]
    search: string
    /** Pinned once per range by the caller so the query key cannot drift. */
    since: Date
    before?: string | undefined
}) {
    return {
        ...(input.projectId === '' ? {} : { projectId: input.projectId }),
        ...(input.serviceIds.length === 0
            ? {}
            : { serviceIds: [...input.serviceIds] }),
        ...(input.environment.trim() === ''
            ? {}
            : { environment: input.environment.trim() }),
        ...(input.deploymentId.trim() === ''
            ? {}
            : { deploymentId: input.deploymentId.trim() }),
        ...(input.levels.length === 0 ? {} : { levels: [...input.levels] }),
        ...(input.streams.length === 0 ? {} : { streams: [...input.streams] }),
        ...(input.search.trim() === '' ? {} : { search: input.search.trim() }),
        // Older pages are bounded by `before`; applying a freshly computed
        // `since` there would silently drop rows that aged out of the window.
        ...(input.before === undefined
            ? { since: input.since }
            : { before: new Date(input.before) }),
        limit: 300,
    }
}
