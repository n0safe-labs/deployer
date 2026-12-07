'use client'

import { keepPreviousData } from '@tanstack/react-query'
import { useEffect, useMemo, useState } from 'react'

import type {
    ServiceObservabilityContainer,
    ServiceObservabilityLogLine,
    ServiceObservabilityMetricSample,
    ServiceObservabilityMetrics,
    ServiceObservabilitySample,
} from '@deployer/bff-contracts'

import { orpc, orpcClient } from '@/lib/orpc'
import { useQuery } from '@/lib/query'

/**
 * Hooks for the service log and metric tabs.
 *
 * Both tabs compose the BFF's `serviceObservability` procedures: an initial read plus a live
 * stream. The runtime keeps no history, so a stream's window starts when the tab subscribes and
 * the initial read is only what the engine can tail right now. Nothing before that exists, and
 * nothing here fills it in.
 */

const MAX_LOG_LINES = 2_000
const MAX_METRIC_SAMPLES = 1_200

function messageOf(error: unknown): string {
    return error instanceof Error ? error.message : String(error)
}

function mergeLines(
    base: readonly ServiceObservabilityLogLine[],
    extra: readonly ServiceObservabilityLogLine[]
): ServiceObservabilityLogLine[] {
    const byId = new Map<string, ServiceObservabilityLogLine>()
    for (const line of base) byId.set(line.id, line)
    for (const line of extra) byId.set(line.id, line)
    return [...byId.values()]
        .sort((left, right) => left.at.localeCompare(right.at))
        .slice(-MAX_LOG_LINES)
}

// ─── Logs ───────────────────────────────────────────────────────────────────

export interface ServiceLogWindow {
    /** Oldest first, merged across the service's containers. */
    lines: readonly ServiceObservabilityLogLine[]
    containers: readonly ServiceObservabilityContainer[]
    serviceName: string | null
    /** Sources the runtime could not answer. */
    notChecked: readonly string[]
    /** Sources this caller may not read. */
    denied: readonly string[]
    paused: boolean
    setPaused: (paused: boolean) => void
    error: string | null
    loading: boolean
}

/**
 * Recent output plus every line the containers write from now on.
 *
 * Pause unsubscribes, so resuming starts a new live window instead of replaying what the tab
 * missed: there is no buffer on the runtime to replay from.
 */
export function useServiceLogStream(serviceId: string): ServiceLogWindow {
    const [lines, setLines] = useState<readonly ServiceObservabilityLogLine[]>(
        []
    )
    const [paused, setPaused] = useState(false)
    const [error, setError] = useState<string | null>(null)

    const query = useQuery({
        ...orpc.serviceObservability.logs.queryOptions({
            input: { params: { serviceId }, query: { limit: 400 } },
        }),
        enabled: serviceId !== '',
        staleTime: Number.POSITIVE_INFINITY,
        refetchOnWindowFocus: false,
    })

    useEffect(() => {
        // eslint-disable-next-line react-hooks/set-state-in-effect -- the log or metrics stream resets its buffer when the stream key changes
        setLines([])
    }, [serviceId])

    useEffect(() => {
        const seeded = query.data
        if (seeded === undefined) return
        const seededLines = seeded.lines
        // eslint-disable-next-line react-hooks/set-state-in-effect -- the log or metrics stream resets its buffer when the stream key changes
        setLines((current) => mergeLines(seededLines, current))
    }, [query.data])

    useEffect(() => {
        if (serviceId === '' || paused) return
        const controller = new AbortController()
        let stop: (() => void) | null = null
        // eslint-disable-next-line react-hooks/set-state-in-effect -- the log or metrics stream resets its buffer when the stream key changes
        setError(null)

        void (async () => {
            try {
                const stream = await orpcClient.serviceObservability.logsStream(
                    { params: { serviceId }, query: {} },
                    { signal: controller.signal }
                )
                const subscription = stream.subscribe({
                    next: (line) => {
                        if (controller.signal.aborted) return
                        setLines((current) => mergeLines(current, [line]))
                    },
                    error: (cause: unknown) => {
                        if (!controller.signal.aborted)
                            setError(messageOf(cause))
                    },
                })
                stop = () => {
                    subscription.unsubscribe()
                }
            } catch (cause) {
                if (!controller.signal.aborted) setError(messageOf(cause))
            }
        })()

        return () => {
            controller.abort()
            stop?.()
        }
    }, [serviceId, paused])

    return {
        lines,
        containers: query.data?.containers ?? [],
        serviceName: query.data?.serviceName ?? null,
        notChecked: query.data?.notChecked ?? [],
        denied: query.data?.denied ?? [],
        paused,
        setPaused,
        error,
        loading: query.isPending,
    }
}

// ─── Metrics ────────────────────────────────────────────────────────────────

export interface ServiceMetricsWindow {
    /** The current read: container status and the newest sample the live feed gave it. */
    snapshot: ServiceObservabilityMetrics | undefined
    /** Samples appended since this tab subscribed, oldest first. */
    samples: readonly ServiceObservabilityMetricSample[]
    /** Per-timestamp aggregate of `samples`, for the charts. */
    history: ServiceMetricsHistory
    error: string | null
    streaming: boolean
    loading: boolean
    refetch: () => void
}

export interface ServiceMetricsHistory {
    times: readonly string[]
    cpu: readonly number[]
    memory: readonly number[]
    networkIn: readonly number[]
    networkOut: readonly number[]
    ioRead: readonly number[]
    ioWrite: readonly number[]
}

/**
 * Aggregate the accumulated samples by timestamp. The same tick emits one event per container,
 * so a timestamp's rows sum into the service's total (memory is the mean share, as in the read).
 */
export function aggregateMetricHistory(
    samples: readonly ServiceObservabilityMetricSample[]
): ServiceMetricsHistory {
    const buckets = new Map<
        string,
        {
            cpu: number
            memory: number
            networkIn: number
            networkOut: number
            ioRead: number
            ioWrite: number
            count: number
        }
    >()
    for (const sample of samples) {
        const current = buckets.get(sample.at) ?? {
            cpu: 0,
            memory: 0,
            networkIn: 0,
            networkOut: 0,
            ioRead: 0,
            ioWrite: 0,
            count: 0,
        }
        current.cpu += sample.cpu
        current.memory += sample.memory
        current.networkIn += sample.networkRxKb
        current.networkOut += sample.networkTxKb
        current.ioRead += sample.ioReadKb
        current.ioWrite += sample.ioWriteKb
        current.count += 1
        buckets.set(sample.at, current)
    }

    const times: string[] = []
    const cpu: number[] = []
    const memory: number[] = []
    const networkIn: number[] = []
    const networkOut: number[] = []
    const ioRead: number[] = []
    const ioWrite: number[] = []

    for (const at of [...buckets.keys()].sort((left, right) =>
        left.localeCompare(right)
    )) {
        const bucket = buckets.get(at)
        if (bucket === undefined) continue
        times.push(at)
        cpu.push(bucket.cpu)
        memory.push(bucket.memory / bucket.count)
        networkIn.push(bucket.networkIn)
        networkOut.push(bucket.networkOut)
        ioRead.push(bucket.ioRead)
        ioWrite.push(bucket.ioWrite)
    }
    return { times, cpu, memory, networkIn, networkOut, ioRead, ioWrite }
}

/** The current read plus the live samples from subscription onwards. */
export function useServiceMetrics(serviceId: string): ServiceMetricsWindow {
    const [samples, setSamples] = useState<
        readonly ServiceObservabilityMetricSample[]
    >([])
    const [error, setError] = useState<string | null>(null)
    const [streaming, setStreaming] = useState(false)

    const query = useQuery({
        ...orpc.serviceObservability.metrics.queryOptions({
            input: { params: { serviceId } },
        }),
        enabled: serviceId !== '',
        refetchInterval: 15_000,
        placeholderData: keepPreviousData,
    })

    useEffect(() => {
        if (serviceId === '') return
        const controller = new AbortController()
        let stop: (() => void) | null = null
        // eslint-disable-next-line react-hooks/set-state-in-effect -- the log or metrics stream resets its buffer when the stream key changes
        setSamples([])
        setError(null)
        setStreaming(true)

        void (async () => {
            try {
                const stream =
                    await orpcClient.serviceObservability.metricsStream(
                        { params: { serviceId } },
                        { signal: controller.signal }
                    )
                const subscription = stream.subscribe({
                    next: (sample) => {
                        if (controller.signal.aborted) return
                        setSamples((current) =>
                            [...current, sample].slice(-MAX_METRIC_SAMPLES)
                        )
                    },
                    error: (cause: unknown) => {
                        if (controller.signal.aborted) return
                        setError(messageOf(cause))
                        setStreaming(false)
                    },
                    complete: () => {
                        if (!controller.signal.aborted) setStreaming(false)
                    },
                })
                stop = () => {
                    subscription.unsubscribe()
                }
            } catch (cause) {
                if (!controller.signal.aborted) {
                    setError(messageOf(cause))
                    setStreaming(false)
                }
            }
        })()

        return () => {
            controller.abort()
            stop?.()
        }
    }, [serviceId])

    const history = useMemo(() => aggregateMetricHistory(samples), [samples])

    return {
        snapshot: query.data,
        samples,
        history,
        error,
        streaming,
        loading: query.isPending,
        refetch: () => {
            void query.refetch()
        },
    }
}

/** The newest sample per container, from the live window; the read is the fallback. */
export function latestSamplesByContainer(
    samples: readonly ServiceObservabilityMetricSample[]
): ReadonlyMap<string, ServiceObservabilitySample> {
    const latest = new Map<string, ServiceObservabilitySample>()
    for (const sample of samples) {
        latest.set(sample.containerId, {
            at: sample.at,
            cpu: sample.cpu,
            memory: sample.memory,
            networkRxKb: sample.networkRxKb,
            networkTxKb: sample.networkTxKb,
            ioReadKb: sample.ioReadKb,
            ioWriteKb: sample.ioWriteKb,
        })
    }
    return latest
}
