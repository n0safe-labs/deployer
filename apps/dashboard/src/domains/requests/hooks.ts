'use client'

import { keepPreviousData } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'

import type {
    RequestsDetail,
    RequestsEvent,
    RequestsQueryInput,
    RequestsStreamQuery,
} from '@deployer/bff-contracts/modules/requests'

import { orpc, orpcClient } from '@/lib/orpc'
import { useQuery } from '@/lib/query'

/**
 * Data hook for the Requests screen.
 *
 * Deliberately no polling: the collector reads the ingress every 10s, and the
 * screen is refetched by an explicit Refresh or by invalidation. A live stream is
 * a separate future feature, not a hidden timer in a table.
 */
const REQUESTS = [orpc.requests.key()] as const

export function useRequests(query: RequestsQueryInput) {
    return useQuery({
        ...orpc.requests.get.queryOptions({ input: { query } }),
        placeholderData: keepPreviousData,
        refetchOnWindowFocus: false,
    })
}

export function useRequestDetail(eventId: string | null) {
    return useQuery({
        ...orpc.requests.detail.queryOptions({
            input: { params: { id: eventId ?? '' } },
        }),
        enabled: eventId !== null,
        staleTime: Number.POSITIVE_INFINITY,
        refetchOnWindowFocus: false,
    })
}

export interface RequestsLiveWindow {
    /** Events the store accepted after this tab subscribed, newest first. */
    events: readonly RequestsEvent[]
    connected: boolean
    error: string | null
    reconnect: () => void
}

const RECONNECT_ATTEMPTS = 5
const CURSOR_OVERLAP_MS = 1_000

function messageOf(error: unknown): string {
    return error instanceof Error ? error.message : String(error)
}

/**
 * Follow the runtime's request tail.
 *
 * The snapshot read seeds the table; this only appends events the store accepted
 * afterwards. `since` starts at the newest snapshot row (minus an overlap), and
 * the hook advances its own cursor as events arrive, so a reconnect asks for the
 * gap instead of replaying the window. Duplicates are dropped by id.
 */
export function useRequestsStream(
    query: Omit<RequestsStreamQuery, 'since'>,
    since: string | null,
    enabled = true
): RequestsLiveWindow {
    const [events, setEvents] = useState<readonly RequestsEvent[]>([])
    const [connected, setConnected] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [nonce, setNonce] = useState(0)
    const cursorRef = useRef<string | null>(since)
    const key = JSON.stringify(query)

    useEffect(() => {
        cursorRef.current = since
        // eslint-disable-next-line react-hooks/set-state-in-effect -- a new filter/window is a new live stream
        setEvents([])
    }, [key, since])

    useEffect(() => {
        if (!enabled) return
        const lifecycle = { disposed: false }
        let attempt = 0
        let retryTimer: ReturnType<typeof setTimeout> | null = null
        let retry: (() => void) | null = null

        const stop = () => {
            const current = retry
            retry = null
            current?.()
        }

        const connect = () => {
            if (lifecycle.disposed) return
            const controller = new AbortController()
            let finish: (() => void) | null = null
            retry = () => {
                controller.abort()
                finish?.()
            }
            void (async () => {
                try {
                    const cursor = cursorRef.current
                    const source = await orpcClient.requests.stream(
                        {
                            query: {
                                ...query,
                                ...(cursor === null
                                    ? {}
                                    : {
                                          since: new Date(
                                              new Date(cursor).getTime() -
                                                  CURSOR_OVERLAP_MS
                                          ),
                                      }),
                            },
                        },
                        { signal: controller.signal }
                    )
                    if (lifecycle.disposed || controller.signal.aborted) return
                    setConnected(true)
                    setError(null)
                    const subscription = source.subscribe({
                        next: (event: RequestsEvent) => {
                            if (lifecycle.disposed || controller.signal.aborted)
                                return
                            cursorRef.current = event.occurredAt
                            setEvents((current) =>
                                current.some((row) => row.id === event.id)
                                    ? current
                                    : [event, ...current].slice(0, 500)
                            )
                        },
                        error: (cause: unknown) => {
                            if (lifecycle.disposed || controller.signal.aborted)
                                return
                            setConnected(false)
                            setError(messageOf(cause))
                            if (attempt >= RECONNECT_ATTEMPTS) return
                            attempt += 1
                            retryTimer = setTimeout(
                                connect,
                                Math.min(15_000, 1_000 * 2 ** attempt)
                            )
                        },
                        complete: () => {
                            if (!lifecycle.disposed) setConnected(false)
                        },
                    })
                    finish = () => {
                        subscription.unsubscribe()
                    }
                } catch (cause) {
                    if (lifecycle.disposed || controller.signal.aborted) return
                    setConnected(false)
                    setError(messageOf(cause))
                    if (attempt >= RECONNECT_ATTEMPTS) return
                    attempt += 1
                    retryTimer = setTimeout(
                        connect,
                        Math.min(15_000, 1_000 * 2 ** attempt)
                    )
                }
            })()
        }

        connect()
        return () => {
            lifecycle.disposed = true
            if (retryTimer !== null) clearTimeout(retryTimer)
            stop()
        }
        // `query` is represented by `key`; depending on the object itself would
        // reconnect on every render.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [key, since, enabled, nonce])

    return {
        events,
        connected,
        error,
        reconnect: () => {
            setNonce((value) => value + 1)
        },
    }
}

/** One detail payload typed for the drawer. */
export type RequestDetail = RequestsDetail

export { REQUESTS }
