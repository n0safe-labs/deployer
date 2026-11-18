'use client'

import { useEffect, useMemo, useRef, useState } from 'react'

import type {
    DockerContainerMetricPoint,
    DockerRuntimeEvent,
} from '@deployer/contracts-entities'

import { orpcClient } from '@/lib/orpc'

const METRICS_ACTIONS = ['metrics'] as const

/** The writer ticks per container; one flush per tick keeps a 30-row list at ~2 renders/s. */
const FLUSH_MS = 400

/** A dropped metrics stream is re-opened, not left off: statistics are cheap to resume. */
const RETRY_MS = 5_000

/** The two figures a decision uses; the write/network counters stay in the stream. */
export type ContainerMetricSnapshot = Pick<
    DockerContainerMetricPoint,
    'cpu' | 'memory'
>

export interface LiveContainerMetrics {
    /** Latest reading per container id. A container with no event is absent. */
    byContainerId: ReadonlyMap<string, ContainerMetricSnapshot>
    /** When the last metric event arrived (null before the first). */
    lastAt: string | null
}

interface MetricsState {
    byContainerId: ReadonlyMap<string, ContainerMetricSnapshot>
    lastAt: string | null
}

/**
 * Live CPU/memory from the engine's metrics writer
 * (`docker-container-metrics-stream`, one event per container per tick). Pass
 * `containerId` to narrow the subscription to one container; omit it for a
 * list.
 *
 * Reads the raw stream instead of the live-query helper: that helper keeps only
 * the newest event of each 100 ms burst, which would pin a list to whichever
 * container the engine happened to report last. Nothing is synthesised — a
 * container the writer has not reported stays absent, and a stream that ends
 * clears the readings instead of leaving them looking live.
 */
export function useContainerLiveMetrics({
    containerId,
    enabled = true,
}: {
    containerId?: string
    enabled?: boolean
} = {}): LiveContainerMetrics {
    const filter = useMemo(
        () => ({
            action: {
                operator: 'in' as const,
                value: [...METRICS_ACTIONS],
            },
            ...(containerId
                ? {
                      containerId: {
                          operator: 'eq' as const,
                          value: containerId,
                      },
                  }
                : {}),
        }),
        [containerId]
    )

    const latestRef = useRef<Map<string, ContainerMetricSnapshot>>(new Map())
    const lastAtRef = useRef<string | null>(null)
    const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
    const [state, setState] = useState<MetricsState>(() => ({
        byContainerId: new Map<string, ContainerMetricSnapshot>(),
        lastAt: null,
    }))

    useEffect(() => {
        if (!enabled) return

        let active = true
        let unsubscribe: (() => void) | null = null
        let retry: ReturnType<typeof setTimeout> | null = null
        // A new target (or a fresh mount) must not inherit readings from the
        // previous subscription.
        latestRef.current = new Map()
        lastAtRef.current = null

        function commit() {
            timerRef.current = null
            if (!active) return
            setState({
                byContainerId: new Map(latestRef.current),
                lastAt: lastAtRef.current,
            })
        }
        // A stream that ends must stop looking live: drop the readings, keep no
        // stale number on screen, and open it again.
        function drop() {
            latestRef.current = new Map()
            lastAtRef.current = null
            if (timerRef.current !== null) {
                clearTimeout(timerRef.current)
                timerRef.current = null
            }
            commit()
            if (active) retry ??= setTimeout(connect, RETRY_MS)
        }
        function receive(event: DockerRuntimeEvent) {
            if (event.source !== 'container') return
            const id = event.payload.containerId
            const point = event.payload.metrics
            if (!id || !point) return
            latestRef.current.set(id, { cpu: point.cpu, memory: point.memory })
            lastAtRef.current = point.at
            // Coalesce the tick's events into one commit: one `setState` per
            // burst instead of one per container.
            timerRef.current ??= setTimeout(commit, FLUSH_MS)
        }
        function connect() {
            retry = null
            if (!active) return
            void orpcClient.docker.runtime
                .stream({ query: { filter } })
                .then((source) => {
                    if (!active) return
                    const subscription = source.subscribe({
                        next: receive,
                        error: drop,
                        complete: drop,
                    })
                    unsubscribe = () => {
                        subscription.unsubscribe()
                    }
                })
                .catch(drop)
        }

        connect()

        return () => {
            active = false
            if (retry !== null) clearTimeout(retry)
            unsubscribe?.()
            if (timerRef.current !== null) {
                clearTimeout(timerRef.current)
                timerRef.current = null
            }
        }
    }, [enabled, filter])

    return state
}
