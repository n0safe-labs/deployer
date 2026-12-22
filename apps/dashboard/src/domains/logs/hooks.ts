'use client'

import { keepPreviousData, useQueryClient } from '@tanstack/react-query'
import {
    useCallback,
    useEffect,
    useMemo,
    useReducer,
    useRef,
    useState,
} from 'react'

import type {
    LogsExplorerQuery,
    LogsStreamEvent,
    LogsStreamQuery,
} from '@deployer/bff-contracts/modules/logs'

import { useInfiniteQuery, useQuery } from '@/lib/query/tanstack'

import { logsEndpoints } from './endpoints'
import { explorerQuery, logRangeSince, type LogRange } from './model'
import {
    LOG_TAIL_STABLE_CONNECTION_MS,
    advanceLogTailCursor,
    appendLogTailLines,
    initialLogTailState,
    liveTailStatus,
    logTailReducer,
    logTailStreamQuery,
    nextLogTailReconnect,
    type LogTailCursor,
    type LogTailLine,
    type LogTailStatus,
} from './models/live-tail'

/** The visible projects for the project filter and project-scoped saved views. */
export function useLogProjects() {
    return useQuery({
        ...logsEndpoints.projectsList.queryOptions({
            input: { query: { limit: 100, offset: 0 } },
        }),
        placeholderData: keepPreviousData,
        staleTime: 30_000,
    })
}

export interface LogExplorerFilters {
    projectId: string
    serviceIds: readonly string[]
    environment: string
    deploymentId: string
    levels: readonly ('info' | 'warn' | 'error')[]
    streams: readonly ('stdout' | 'stderr')[]
    search: string
    range: LogRange
}

/**
 * The explorer's paged read.
 *
 * Page 0 is the newest window; every later page walks older by `nextCursor`.
 * The screen reverses the page order before flattening so the viewer still reads
 * oldest-first, the direction every other log surface uses.
 */
export function useLogExplorer(filters: LogExplorerFilters, enabled = true) {
    // One window start per selected range: a value computed at render time would
    // change every render and make the query key (and every loaded page) drift.
    const since = useMemo(() => logRangeSince(filters.range), [filters.range])
    const queryClient = useQueryClient()
    const query = useInfiniteQuery({
        ...logsEndpoints.explore.infiniteOptions({
            input: (before: string | undefined) => ({
                query: explorerQuery({
                    ...filters,
                    since,
                    before,
                }) satisfies LogsExplorerQuery,
            }),
            initialPageParam: undefined as string | undefined,
            getNextPageParam: (last) => last.nextCursor ?? undefined,
        }),
        enabled,
        placeholderData: keepPreviousData,
        refetchOnWindowFocus: false,
        staleTime: 15_000,
    })

    return {
        ...query,
        /** Back to the newest window: drop every older page instead of re-reading it. */
        resetToNewest: () =>
            queryClient.resetQueries({
                queryKey: logsEndpoints.explore.key(),
            }),
    }
}

export interface LogTailFilters {
    projectId: string
    serviceIds: readonly string[]
    environment: string
    deploymentId: string
    levels: readonly ('info' | 'warn' | 'error')[]
    streams: readonly ('stdout' | 'stderr')[]
    search: string
    range: LogRange
}

export interface LogTailOptions {
    enabled?: boolean
    /** The newest loaded scrollback line; the tail resumes strictly after it. */
    initialCursor?: LogTailCursor | null
}

export interface LogTailWindow {
    /** Newest lines received after the scrollback cursor, oldest first. */
    lines: readonly LogTailLine[]
    follow: boolean
    setFollow: (follow: boolean) => void
    paused: boolean
    status: LogTailStatus
    streaming: boolean
    retrying: boolean
    ended: boolean
    error: string | null
    reconnect: () => void
}

function messageOf(error: unknown): string {
    return error instanceof Error ? error.message : String(error)
}

const QUERY_EPOCH = new Date(0)

/**
 * Follow the cross-service persisted log tail.
 *
 * The stream is push-only: one observable subscription, no poll. On a drop the
 * hook reconnects with the last emitted line's `occurredAt`/`id` as
 * `after`/`afterId`, and `appendLogTailLines` de-duplicates by line id so a
 * replay never doubles a row. Pausing keeps `follow: false`: the stream
 * catches up to the latest persisted line and ends, then shows Caught up.
 */
export function useLogTail(
    filters: LogTailFilters,
    options: LogTailOptions = {}
): LogTailWindow {
    const enabled = options.enabled ?? true
    const initialCursor = options.initialCursor ?? null
    const since = useMemo(() => logRangeSince(filters.range), [filters.range])
    const baseQuery = logTailStreamQuery({
        projectId: filters.projectId,
        serviceIds: filters.serviceIds,
        environment: filters.environment,
        deploymentId: filters.deploymentId,
        levels: filters.levels,
        streams: filters.streams,
        search: filters.search,
        since,
        cursor: null,
        follow: false,
        now: QUERY_EPOCH,
    })
    const queryKey = JSON.stringify(baseQuery)
    const baseQueryRef = useRef<LogsStreamQuery>(baseQuery)
    baseQueryRef.current = baseQuery

    const [state, dispatch] = useReducer(logTailReducer, undefined, () =>
        initialLogTailState()
    )
    const [lines, setLines] = useState<readonly LogTailLine[]>([])
    const [reconnectNonce, setReconnectNonce] = useState(0)
    const cursorRef = useRef<LogTailCursor | null>(initialCursor)
    const latestCursor = useRef<LogTailCursor | null>(initialCursor)

    useEffect(() => {
        latestCursor.current = initialCursor
        if (initialCursor === null) return
        cursorRef.current = advanceLogTailCursor(
            cursorRef.current,
            initialCursor
        )
    }, [initialCursor])

    const previousQueryKey = useRef(queryKey)
    useEffect(() => {
        if (previousQueryKey.current === queryKey) return
        previousQueryKey.current = queryKey
        cursorRef.current = latestCursor.current
        setLines([])
        dispatch({ type: 'reset' })
    }, [queryKey])

    const follow = state.follow
    useEffect(() => {
        if (!enabled) return
        let disposed = false
        let attempt = 0
        let retryTimer: ReturnType<typeof setTimeout> | null = null
        let controller: AbortController | null = null
        let subscription: { unsubscribe: () => void } | null = null
        let connectedAt = 0

        const cleanup = () => {
            controller?.abort()
            subscription?.unsubscribe()
            controller = null
            subscription = null
        }

        const reportFailure = (message: string) => {
            cleanup()
            if (disposed) return
            const plan = nextLogTailReconnect(attempt)
            if (!plan.retry) {
                dispatch({ type: 'failed', message })
                return
            }
            attempt = plan.attempt
            dispatch({ type: 'disconnect', message })
            retryTimer = setTimeout(() => {
                retryTimer = null
                connect()
            }, plan.delayMs)
        }

        const connect = () => {
            if (disposed) return
            const current = new AbortController()
            controller = current
            connectedAt = Date.now()
            dispatch({ type: 'connecting' })
            const cursor = cursorRef.current
            const query: LogsStreamQuery = {
                ...baseQueryRef.current,
                follow,
                ...(cursor === null
                    ? follow
                        ? { after: new Date() }
                        : {}
                    : {
                          after: new Date(cursor.occurredAt),
                          afterId: cursor.id,
                      }),
            }
            void (async () => {
                try {
                    const source = await logsEndpoints.stream.call(
                        { query },
                        { signal: current.signal }
                    )
                    if (disposed || current.signal.aborted) return
                    dispatch({ type: 'open' })
                    subscription = source.subscribe({
                        next: (event: LogsStreamEvent) => {
                            if (disposed || current.signal.aborted) return
                            if (event.type === 'line') {
                                cursorRef.current = advanceLogTailCursor(
                                    cursorRef.current,
                                    event.line
                                )
                                setLines((previous) =>
                                    appendLogTailLines(previous, [event.line])
                                )
                                dispatch({ type: 'line' })
                                if (
                                    Date.now() - connectedAt >
                                    LOG_TAIL_STABLE_CONNECTION_MS
                                ) {
                                    attempt = 0
                                }
                                return
                            }
                            cleanup()
                            if (follow) {
                                reportFailure(
                                    'The live stream ended before it was paused.'
                                )
                            } else {
                                dispatch({ type: 'end' })
                            }
                        },
                        error: (cause: unknown) => {
                            if (disposed || current.signal.aborted) return
                            reportFailure(messageOf(cause))
                        },
                        complete: () => {
                            if (disposed || current.signal.aborted) return
                            cleanup()
                            if (follow) {
                                reportFailure('The live stream disconnected.')
                            } else {
                                dispatch({ type: 'end' })
                            }
                        },
                    })
                } catch (cause) {
                    if (disposed || current.signal.aborted) return
                    reportFailure(messageOf(cause))
                }
            })()
        }

        connect()
        return () => {
            disposed = true
            if (retryTimer !== null) clearTimeout(retryTimer)
            cleanup()
        }
    }, [enabled, queryKey, follow, reconnectNonce])

    const setFollow = useCallback((next: boolean) => {
        dispatch({ type: 'follow', follow: next })
    }, [])
    const reconnect = useCallback(() => {
        dispatch({ type: 'reset' })
        setReconnectNonce((current) => current + 1)
    }, [])

    return {
        lines,
        follow,
        setFollow,
        paused: !follow,
        status: liveTailStatus(state, { enabled }),
        streaming: enabled && state.phase === 'streaming',
        retrying: state.phase === 'reconnecting',
        ended: state.phase === 'ended',
        error: state.error,
        reconnect,
    }
}
