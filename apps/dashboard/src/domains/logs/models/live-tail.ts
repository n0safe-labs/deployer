import type {
    LogsExplorerLine,
    LogsStreamQuery,
} from '@deployer/bff-contracts/modules/logs'
import type { LogsStreamEvent } from '@deployer/bff-contracts/modules/logs'

import { mergeStreamItems } from '@/lib/query/stream-feed/stream-feed'

/** The newest lines the live tail keeps; older scrollback is not loaded past it. */
export const LOG_TAIL_MAX_LINES = 5_000
/** Consecutive reconnects before the tail declares the stream stopped. */
export const LOG_TAIL_RECONNECT_ATTEMPTS = 5
/** A stable connection resets the retry budget after this long. */
export const LOG_TAIL_STABLE_CONNECTION_MS = 30_000
export const LOG_TAIL_RETRY_BASE_MS = 1_000
export const LOG_TAIL_RETRY_MAX_MS = 15_000

export type LogTailLine = Extract<LogsStreamEvent, { type: 'line' }>['line']

/** The runtime stream's exclusive keyset cursor: reconnect strictly after it. */
export interface LogTailCursor {
    readonly occurredAt: string
    readonly id: string
}

export interface LogTailCursorSource {
    readonly id: string
    readonly occurredAt: string
}

export function logTailCursorOf(line: LogTailCursorSource): LogTailCursor {
    return { occurredAt: line.occurredAt, id: line.id }
}

/**
 * Compare two keyset cursors in the runtime's ascending order.
 * Returns negative when `left` is older, positive when `right` is newer.
 */
export function compareLogTailCursors(
    left: LogTailCursorSource,
    right: LogTailCursorSource
): number {
    const byTime = left.occurredAt.localeCompare(right.occurredAt)
    return byTime === 0 ? left.id.localeCompare(right.id) : byTime
}

/**
 * Advance the cursor to the newest emitted line without ever moving it back.
 * The runtime orders by `(occurredAt, id)`, so a replay of an older row must not
 * rewind the resume point.
 */
export function advanceLogTailCursor(
    current: LogTailCursor | null,
    line: LogTailCursorSource
): LogTailCursor {
    if (current === null) return logTailCursorOf(line)
    return compareLogTailCursors(line, current) > 0
        ? logTailCursorOf(line)
        : current
}

/**
 * Merge new lines into the bounded window, oldest first.
 *
 * De-duplicates by line id (the runtime row id) and keeps the newest
 * `LOG_TAIL_MAX_LINES`, so a reconnect replay never duplicates a line and never
 * drops a fresh line in favour of an older one.
 */
export function appendLogTailLines<T extends LogTailCursorSource>(
    previous: readonly T[],
    incoming: readonly T[],
    limit: number = LOG_TAIL_MAX_LINES
): T[] {
    return mergeStreamItems(previous, incoming, {
        limit,
        at: (line) => line.occurredAt,
        order: 'oldest-first',
    })
}

/** Project a runtime stream line into the explorer's display shape. */
export function logTailLineView(
    line: LogTailLine,
    serviceNames: ReadonlyMap<string, string>
): LogsExplorerLine {
    return {
        ...line,
        serviceName:
            line.serviceId === null
                ? null
                : (serviceNames.get(line.serviceId) ?? null),
        nodeName: null,
    }
}

// ─── Stream lifecycle ────────────────────────────────────────────────────────

export type LogTailPhase =
    'idle' | 'connecting' | 'streaming' | 'reconnecting' | 'ended' | 'failed'

export interface LogTailState {
    /** True while the tail should stay subscribed; false is Pause. */
    readonly follow: boolean
    readonly phase: LogTailPhase
    readonly attempt: number
    readonly error: string | null
}

export const INITIAL_LOG_TAIL_STATE: LogTailState = {
    follow: true,
    phase: 'idle',
    attempt: 0,
    error: null,
}

export function initialLogTailState(follow = true): LogTailState {
    return { ...INITIAL_LOG_TAIL_STATE, follow }
}

export type LogTailAction =
    | { readonly type: 'follow'; readonly follow: boolean }
    | { readonly type: 'connecting' }
    | { readonly type: 'open' }
    | { readonly type: 'line' }
    | { readonly type: 'end' }
    | { readonly type: 'disconnect'; readonly message: string }
    | { readonly type: 'failed'; readonly message: string }
    | { readonly type: 'reset' }

/** Pure state machine for the tail's connection banner and pause/follow state. */
export function logTailReducer(
    state: LogTailState,
    action: LogTailAction
): LogTailState {
    switch (action.type) {
        case 'follow':
            return {
                ...state,
                follow: action.follow,
                phase: 'idle',
                attempt: 0,
                error: null,
            }
        case 'connecting':
            return {
                ...state,
                phase: state.attempt > 0 ? 'reconnecting' : 'connecting',
                error: state.attempt > 0 ? state.error : null,
            }
        case 'open':
        case 'line':
            return { ...state, phase: 'streaming', error: null }
        case 'end':
            return { ...state, phase: 'ended', attempt: 0, error: null }
        case 'disconnect':
            return {
                ...state,
                phase: 'reconnecting',
                attempt: state.attempt + 1,
                error: action.message,
            }
        case 'failed':
            return {
                ...state,
                phase: 'failed',
                error: action.message,
            }
        case 'reset':
            return {
                ...INITIAL_LOG_TAIL_STATE,
                follow: state.follow,
            }
    }
}

export interface LogTailReconnectPlan {
    readonly retry: boolean
    readonly attempt: number
    readonly delayMs: number
}

/** Bounded exponential backoff for a dropped stream; no timer polls data. */
export function nextLogTailReconnect(attempt: number): LogTailReconnectPlan {
    if (attempt >= LOG_TAIL_RECONNECT_ATTEMPTS) {
        return { retry: false, attempt, delayMs: 0 }
    }
    const next = attempt + 1
    return {
        retry: true,
        attempt: next,
        delayMs: Math.min(
            LOG_TAIL_RETRY_MAX_MS,
            LOG_TAIL_RETRY_BASE_MS * 2 ** (next - 1)
        ),
    }
}

export interface LogTailStatus {
    readonly tone: 'idle' | 'live' | 'motion' | 'fault'
    readonly word: string
}

/**
 * One truthful status word for the tail. A paused tail is never reported as
 * live, a failed stream is never reported as steady, and an unstarted tail is
 * "Not checked" rather than implied healthy.
 */
export function liveTailStatus(
    state: LogTailState,
    options: { readonly enabled?: boolean } = {}
): LogTailStatus {
    if (options.enabled === false) return { tone: 'idle', word: 'Not checked' }
    if (!state.follow) {
        switch (state.phase) {
            case 'failed':
                return { tone: 'fault', word: 'Stream stopped' }
            case 'reconnecting':
                return { tone: 'motion', word: 'Reconnecting' }
            case 'connecting':
            case 'streaming':
                return { tone: 'idle', word: 'Catching up' }
            case 'ended':
                return { tone: 'idle', word: 'Caught up' }
            case 'idle':
                return { tone: 'idle', word: 'Paused' }
        }
    }
    switch (state.phase) {
        case 'failed':
            return { tone: 'fault', word: 'Stream stopped' }
        case 'reconnecting':
            return { tone: 'motion', word: 'Reconnecting' }
        case 'streaming':
            return { tone: 'live', word: 'Live tail' }
        case 'ended':
            return { tone: 'idle', word: 'Ended' }
        case 'connecting':
        case 'idle':
            return { tone: 'idle', word: 'Connecting' }
    }
}

// ─── Query ───────────────────────────────────────────────────────────────────

export interface LogTailFilterInput {
    readonly projectId: string
    readonly serviceIds: readonly string[]
    readonly environment: string
    readonly deploymentId: string
    readonly levels: readonly ('info' | 'warn' | 'error')[]
    readonly streams: readonly ('stdout' | 'stderr')[]
    readonly search: string
    readonly since: Date
}

export interface LogTailQueryInput extends LogTailFilterInput {
    readonly cursor: LogTailCursor | null
    readonly follow: boolean
    /** The instant the live window starts when there is no scrollback cursor. */
    readonly now: Date
}

/**
 * The BFF stream query. Blank URL filters are omitted, a loaded scrollback
 * cursor resumes with `after`/`afterId`, and a fresh live tail starts at `now`
 * instead of replaying history the explorer already showed.
 */
export function logTailStreamQuery(input: LogTailQueryInput): LogsStreamQuery {
    const environment = input.environment.trim()
    const deploymentId = input.deploymentId.trim()
    const search = input.search.trim()
    return {
        ...(input.projectId === '' ? {} : { projectId: input.projectId }),
        ...(input.serviceIds.length === 0
            ? {}
            : { serviceIds: [...input.serviceIds] }),
        ...(environment === '' ? {} : { environment }),
        ...(deploymentId === '' ? {} : { deploymentId }),
        ...(input.levels.length === 0 ? {} : { levels: [...input.levels] }),
        ...(input.streams.length === 0 ? {} : { streams: [...input.streams] }),
        ...(search === '' ? {} : { search }),
        since: input.since,
        ...(input.cursor === null
            ? input.follow
                ? { after: input.now }
                : {}
            : {
                  after: new Date(input.cursor.occurredAt),
                  afterId: input.cursor.id,
              }),
        follow: input.follow,
        limit: 300,
    }
}
