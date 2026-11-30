/**
 * Search, level filtering and the URL state for the console.
 *
 * Search is highlight-first: matching is computed for every buffered line, and the
 * caller decides whether non-matching lines stay visible (default) or are removed
 * (`onlyMatches`). Match navigation walks `flat`, which is built once per query.
 */
import { LOG_LEVELS, type LogLevel } from './log-line'

import type { MatchRange, ParsedLogLine } from './parse'

export interface LineMatch {
    lineId: string
    range: MatchRange
    /** Position in the whole result set, so `n` / `N` can step through it. */
    index: number
}

export interface LogMatchIndex {
    total: number
    perLine: ReadonlyMap<string, readonly MatchRange[]>
    flat: readonly LineMatch[]
}

/** Case-insensitive, non-overlapping literal matches of `query` in `text`. */
export function findMatchRanges(text: string, query: string): MatchRange[] {
    const needle = query.trim().toLowerCase()
    if (needle === '') return []
    const haystack = text.toLowerCase()
    // Lowercasing can change length for exotic characters; offsets would then drift.
    if (haystack.length !== text.length) return []
    const ranges: MatchRange[] = []
    let from = 0
    for (;;) {
        const index = haystack.indexOf(needle, from)
        if (index === -1) break
        ranges.push({ start: index, end: index + needle.length })
        from = index + needle.length
    }
    return ranges
}

export function matchLogLines(
    lines: readonly ParsedLogLine[],
    query: string
): LogMatchIndex {
    const perLine = new Map<string, MatchRange[]>()
    const flat: LineMatch[] = []
    if (query.trim() === '') return { total: 0, perLine, flat }

    for (const prepared of lines) {
        const ranges = findMatchRanges(prepared.plain, query)
        if (ranges.length === 0) continue
        perLine.set(prepared.line.id, ranges)
        for (const range of ranges) {
            flat.push({
                lineId: prepared.line.id,
                range,
                index: flat.length,
            })
        }
    }
    return { total: flat.length, perLine, flat }
}

/** Keep the lines whose level is enabled. An empty set hides every line. */
export function filterLogLines(
    lines: readonly ParsedLogLine[],
    levels: readonly LogLevel[]
): readonly ParsedLogLine[] {
    if (levels.length === LOG_LEVELS.length) return lines
    const enabled = new Set(levels)
    return lines.filter((prepared) => enabled.has(prepared.line.level))
}

/** Buffer-scoped counts, in the toolbar's fixed order. */
export function countLogLevels(
    lines: readonly ParsedLogLine[]
): Record<LogLevel, number> {
    const counts: Record<LogLevel, number> = {
        error: 0,
        warn: 0,
        info: 0,
        debug: 0,
    }
    for (const prepared of lines) counts[prepared.line.level] += 1
    return counts
}

/** Lines that arrived after `anchorId`; every line when the anchor was evicted. */
export function countLinesAfter(
    lines: readonly { id: string }[],
    anchorId: string | null
): number {
    if (anchorId === null) return 0
    for (let i = lines.length - 1; i >= 0; i -= 1) {
        if (lines[i]?.id === anchorId) return lines.length - 1 - i
    }
    return lines.length
}

/**
 * The console-owned part of the URL. Target and time window (`container`,
 * `since`, `until`) belong to the mount and are preserved by `serialise…`.
 */
export interface LogSearchState {
    q: string
    /** Enabled levels. All four, or a subset; empty is normalised to all. */
    levels: readonly LogLevel[]
    /** Hide non-matching lines instead of dimming them. */
    onlyMatches: boolean
    follow: boolean
    wrap: boolean
    timestamps: boolean
}

export const DEFAULT_LOG_SEARCH_STATE: LogSearchState = {
    q: '',
    levels: LOG_LEVELS,
    onlyMatches: false,
    follow: true,
    wrap: true,
    timestamps: true,
}

export const LOG_SEARCH_KEYS = [
    'q',
    'levels',
    'only',
    'follow',
    'wrap',
    'time',
] as const

function toParams(input: string | URLSearchParams): URLSearchParams {
    if (input instanceof URLSearchParams) return new URLSearchParams(input)
    return new URLSearchParams(input.startsWith('?') ? input.slice(1) : input)
}

function flag(
    params: URLSearchParams,
    key: string,
    fallback: boolean
): boolean {
    const value = params.get(key)
    if (value === null) return fallback
    return value !== '0' && value !== 'false'
}

export function parseLogSearchState(
    input: string | URLSearchParams
): LogSearchState {
    const params = toParams(input)
    const rawLevels = params.get('levels')
    let levels: readonly LogLevel[] = LOG_LEVELS
    if (rawLevels === 'none') {
        levels = []
    } else if (rawLevels !== null && rawLevels !== '' && rawLevels !== 'all') {
        const parsed = rawLevels.split(',').filter(
            (value): value is LogLevel =>
                (LOG_LEVELS as readonly string[]).includes(value)
        )
        if (parsed.length > 0) levels = parsed
    }

    return {
        q: params.get('q') ?? '',
        levels,
        onlyMatches: flag(params, 'only', false),
        follow: flag(params, 'follow', true),
        wrap: flag(params, 'wrap', true),
        timestamps: flag(params, 'time', true),
    }
}

/**
 * Write the console keys into `base`, leaving every other parameter untouched so
 * a mount keeps `container` / `since` / `until` it owns.
 */
export function serialiseLogSearchState(
    state: LogSearchState,
    base?: string | URLSearchParams
): string {
    const params = base === undefined ? new URLSearchParams() : toParams(base)
    for (const key of LOG_SEARCH_KEYS) params.delete(key)

    const query = state.q.trim()
    if (query !== '') params.set('q', query)

    const levels = state.levels
    if (levels.length === 0) params.set('levels', 'none')
    else if (levels.length !== LOG_LEVELS.length)
        params.set(
            'levels',
            LOG_LEVELS.filter((level) => levels.includes(level)).join(',')
        )

    if (state.onlyMatches) params.set('only', '1')
    if (!state.follow) params.set('follow', '0')
    if (!state.wrap) params.set('wrap', '0')
    if (!state.timestamps) params.set('time', '0')
    return params.toString()
}

/** Named namespace for route code: `logSearchState.parse`, `.serialise`. */
export const logSearchState = {
    defaults: DEFAULT_LOG_SEARCH_STATE,
    keys: LOG_SEARCH_KEYS,
    levels: LOG_LEVELS,
    parse: parseLogSearchState,
    serialise: serialiseLogSearchState,
} as const
