import type { LogsExplorerLine } from '@deployer/bff-contracts/modules/logs'
import type { SavedViewFilters } from '@deployer/bff-contracts/modules/saved-views'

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

/**
 * One positive term to highlight in the viewer for the structured search.
 * Skips negations and `field:value` predicates (including unknown keys) and
 * returns the first quoted phrase or bare word; an unclosed quote reads to
 * the end like the server parser. Empty when the query has no positive term.
 */
export function logHighlightTerm(search: string): string {
    let index = 0
    const isSpace = (char: string) => /\s/.test(char)
    while (index < search.length) {
        while (index < search.length && isSpace(search[index] ?? '')) {
            index += 1
        }
        if (index >= search.length) break
        let negated = false
        if (
            search[index] === '-' &&
            index + 1 < search.length &&
            !isSpace(search[index + 1] ?? '')
        ) {
            negated = true
            index += 1
        }
        if (search[index] === '"') {
            let end = index + 1
            while (end < search.length && search[end] !== '"') end += 1
            const value = search.slice(index + 1, end)
            index = end < search.length ? end + 1 : search.length
            if (!negated && value.trim() !== '') return value
            continue
        }
        let end = index
        while (end < search.length && !isSpace(search[end] ?? '')) end += 1
        const token = search.slice(index, end)
        index = end
        if (negated || token === '' || token.includes(':')) continue
        return token
    }
    return ''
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

export const LOG_LEVEL_FILTERS = ['all', 'info', 'warn', 'error'] as const
export type LogLevelFilter = (typeof LOG_LEVEL_FILTERS)[number]

export const LOG_STREAM_FILTERS = ['all', 'stdout', 'stderr'] as const
export type LogStreamFilter = (typeof LOG_STREAM_FILTERS)[number]

/** The `/logs` URL filters a saved view stores (mirrors `savedViewAllowedFilterKeys.logs`). */
export const LOG_VIEW_FILTER_KEYS = [
    'project',
    'service',
    'environment',
    'deployment',
    'level',
    'stream',
    'q',
    'range',
] as const

/** The explorer's URL filter state; also the shape persisted in saved-view filters. */
export interface LogViewState {
    project: string
    service: string
    environment: string
    deployment: string
    level: LogLevelFilter
    stream: LogStreamFilter
    q: string
    range: LogRange
}

export const DEFAULT_LOG_VIEW_STATE: LogViewState = {
    project: '',
    service: '',
    environment: '',
    deployment: '',
    level: 'all',
    stream: 'all',
    q: '',
    range: '24h',
}

function isRange(value: unknown): value is LogRange {
    return (
        typeof value === 'string' &&
        (LOG_RANGE_VALUES as readonly string[]).includes(value)
    )
}

function isLevelFilter(value: unknown): value is LogLevelFilter {
    return (
        typeof value === 'string' &&
        (LOG_LEVEL_FILTERS as readonly string[]).includes(value)
    )
}

function isStreamFilter(value: unknown): value is LogStreamFilter {
    return (
        typeof value === 'string' &&
        (LOG_STREAM_FILTERS as readonly string[]).includes(value)
    )
}

/** Serialise the explorer's URL state to the flat saved-view filter map. */
export function toLogViewFilters(state: LogViewState): SavedViewFilters {
    return {
        project: state.project,
        service: state.service,
        environment: state.environment,
        deployment: state.deployment,
        level: state.level,
        stream: state.stream,
        q: state.q,
        range: state.range,
    }
}

/**
 * Map a stored saved-view filter map back to URL state. Only recognised keys
 * with valid values are applied; stale or malformed keys are named in
 * `ignoredKeys` so the screen can say what was skipped instead of throwing
 * away the rest of the view.
 */
export function fromLogViewFilters(
    filters: Readonly<Record<string, unknown>>
): {
    state: LogViewState
    ignoredKeys: string[]
} {
    const allowed = new Set<string>(LOG_VIEW_FILTER_KEYS)
    const ignored = new Set<string>()
    const state: LogViewState = { ...DEFAULT_LOG_VIEW_STATE }
    for (const [key, value] of Object.entries(filters)) {
        if (!allowed.has(key)) {
            ignored.add(key)
            continue
        }
        switch (key) {
            case 'level':
                if (isLevelFilter(value)) state.level = value
                else ignored.add(key)
                break
            case 'stream':
                if (isStreamFilter(value)) state.stream = value
                else ignored.add(key)
                break
            case 'range':
                if (isRange(value)) state.range = value
                else ignored.add(key)
                break
            default: {
                if (typeof value === 'string') {
                    state[
                        key as
                            | 'project'
                            | 'service'
                            | 'environment'
                            | 'deployment'
                            | 'q'
                    ] = value
                } else {
                    ignored.add(key)
                }
                break
            }
        }
    }
    return { state, ignoredKeys: [...ignored].sort() }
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
