'use client'

import { keepPreviousData } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import type {
    ServiceObservabilityContainer,
    ServiceObservabilityLogLine,
    ServiceObservabilityMetricSample,
    ServiceObservabilityMetrics,
    ServiceObservabilitySample,
} from '@deployer/bff-contracts'

import { useQuery } from '@/lib/query/tanstack'

import { serviceConfigEndpoints } from '../endpoints'
import { canLoadOlder, MAX_LOG_LINES } from '../models/observability-logs.model'

/**
 * Hooks for the service log and metric tabs.
 *
 * Both tabs compose the BFF's `serviceObservability` procedures: an initial read plus a live
 * stream. The runtime keeps no history, so a stream's window starts when the tab subscribes and
 * the initial read is only what the engine can tail right now. Nothing before that exists, and
 * nothing here fills it in.
 *
 * The same hooks serve the release detail: pass `deploymentId` to narrow the read and the
 * streams to one deployment's replicas, and `containers` to follow a subset of them.
 */

const MAX_METRIC_SAMPLES = 1_200
/** Consecutive reconnects before the stream is declared lost and waits for a manual retry. */
const RECONNECT_ATTEMPTS = 5
/** A stable connection resets the retry budget after this long. */
const STABLE_CONNECTION_MS = 30_000
/**
 * A container can be quiet for a long time (a build step waiting on the network). Five minutes
 * is long enough to be legitimate and short enough that a half-open SSE socket is not reported
 * as "Streaming" forever.
 */
const LOG_QUIET_MS = 5 * 60_000
/** Docker emits metric samples every few seconds, so a minute of silence is a dead socket. */
const METRIC_QUIET_MS = 60_000

function messageOf(error: unknown): string {
    return error instanceof Error ? error.message : String(error)
}

function mergeLines(
    base: readonly ServiceObservabilityLogLine[],
    extra: readonly ServiceObservabilityLogLine[]
): ServiceObservabilityLogLine[] {
    const byKey = new Map<string, ServiceObservabilityLogLine>()
    // The live tail and the persisted store identify the same line differently;
    // the content key merges them without collapsing distinct lines.
    const keyOf = (line: ServiceObservabilityLogLine) =>
        `${line.containerId}\u0000${line.at}\u0000${line.stream}\u0000${line.text}`
    for (const line of base) byKey.set(keyOf(line), line)
    for (const line of extra) byKey.set(keyOf(line), line)
    return [...byKey.values()]
        .sort((left, right) => left.at.localeCompare(right.at))
        .slice(-MAX_LOG_LINES)
}

const SELECTED_PREFIX = 'selected:'

function containerKey(containers: readonly string[] | undefined): string {
    return containers === undefined
        ? ''
        : `${SELECTED_PREFIX}${containers.join('\u0000')}`
}

/** The selected container set from its key: null means every container. */
function selectedFromKey(key: string): Set<string> | null {
    if (key === '') return null
    return new Set(
        key
            .slice(SELECTED_PREFIX.length)
            .split('\u0000')
            .filter((value) => value !== '')
    )
}

/** What a narrowing scope sends: absent means the whole service, empty means nothing. */
export interface ServiceObservabilityScope {
    /** Narrow the read and the stream to the containers of one deployment. */
    deploymentId?: string | undefined
    /**
     * Container names or ids to follow; absent means every container, empty means none.
     * A log read still lists every deployment container so a replica picker keeps its
     * options while only a subset is followed.
     */
    containers?: readonly string[] | undefined
    /**
     * Re-read and re-subscribe when this changes. The release page passes a value that
     * changes when the deployment settles, so the replicas that appeared during the rollout
     * are picked up without the page polling the stream.
     */
    revision?: string | undefined
}

export interface ServiceLogStreamOptions extends ServiceObservabilityScope {
    /** Read and subscribe only when true (default). */
    enabled?: boolean
    /**
     * What Pause means. `close` (default) unsubscribes and resumes on a new live window.
     * `freeze` keeps the subscription open, buffers what arrives and flushes it on resume:
     * the release page uses it so pausing never loses a line.
     */
    pauseBehavior?: 'close' | 'freeze'
    /** Start of the persisted history read; defaults to the last 24 hours. */
    historySince?: Date
}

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
    /** The last stream error; null while connected. */
    error: string | null
    /** True while a retry is scheduled. */
    retrying: boolean
    streaming: boolean
    loading: boolean
    /** The initial read failed; the stream may still be running. */
    readError: string | null
    /** Re-subscribe now (after the automatic retries gave up). */
    reconnect: () => void
    /** Re-read the tail and the container list. */
    refresh: () => void
    /** Load the page before the oldest history line currently held. */
    loadOlder: () => void
    loadingOlder: boolean
    /** True when the store has older lines behind the loaded page. */
    hasOlder: boolean
    /** True when the window holds `maxLines`: older pages would be pruned on arrival. */
    atCap: boolean
    /** The newest lines the window keeps; older lines live in the Logs explorer. */
    maxLines: number
    /** The oldest instant the runtime's store currently keeps. */
    retentionFrom: string | null
    historyError: string | null
}

interface FollowStatus {
    streaming: boolean
    error: string | null
    retrying: boolean
}

interface StreamObserver<T> {
    next: (value: T) => void
    error: (error: unknown) => void
    complete: () => void
}

interface StreamSource<T> {
    subscribe: (observer: StreamObserver<T>) => { unsubscribe: () => void }
}

function backoffMs(attempt: number): number {
    return Math.min(15_000, 1_000 * 2 ** attempt)
}

/**
 * Follow one observable until the returned stop function is called.
 *
 * A dropped connection (an error, or a silent socket) is retried with exponential backoff up
 * to a bounded number of attempts, and every state is reported so the panel can say
 * "Reconnecting…" instead of claiming it is streaming. A clean completion is an end, not a
 * failure: the containers stopped writing and there is nothing to replay.
 */
function followStream<T>({
    open,
    onValue,
    onStatus,
    quietMs,
    quietAfterFirstValue = false,
}: {
    open: (signal: AbortSignal) => StreamSource<T> | Promise<StreamSource<T>>
    onValue: (value: T) => void
    onStatus: (status: FollowStatus) => void
    quietMs: number
    /**
     * Only treat silence as a dead connection after a first value arrived. A metric feed
     * with no running container is legitimately silent; a log feed must not be.
     */
    quietAfterFirstValue?: boolean
}): () => void {
    let disposed = false
    let attempt = 0
    let connectedAt = 0
    let hasValue = false
    let lastValueAt = Date.now()
    let retryTimer: ReturnType<typeof setTimeout> | null = null
    let controller: AbortController | null = null
    let subscription: { unsubscribe: () => void } | null = null

    const cleanup = () => {
        controller?.abort()
        subscription?.unsubscribe()
        controller = null
        subscription = null
    }

    const report = (status: FollowStatus) => {
        if (!disposed) onStatus(status)
    }

    const fail = (cause: unknown) => {
        cleanup()
        if (disposed) return
        const retrying = attempt < RECONNECT_ATTEMPTS
        report({ streaming: false, error: messageOf(cause), retrying })
        if (!retrying) return
        attempt += 1
        retryTimer = setTimeout(
            () => {
                retryTimer = null
                connect()
            },
            backoffMs(attempt - 1)
        )
    }

    const connect = () => {
        if (disposed) return
        const current = new AbortController()
        controller = current
        lastValueAt = Date.now()
        void (async () => {
            try {
                const stream = await open(current.signal)
                if (current.signal.aborted) return
                connectedAt = Date.now()
                report({ streaming: true, error: null, retrying: false })
                subscription = stream.subscribe({
                    next: (value) => {
                        if (disposed || current.signal.aborted) return
                        lastValueAt = Date.now()
                        hasValue = true
                        if (Date.now() - connectedAt > STABLE_CONNECTION_MS) {
                            attempt = 0
                        }
                        onValue(value)
                    },
                    error: (cause: unknown) => {
                        if (disposed || current.signal.aborted) return
                        fail(cause)
                    },
                    complete: () => {
                        if (disposed || current.signal.aborted) return
                        cleanup()
                        report({
                            streaming: false,
                            error: null,
                            retrying: false,
                        })
                    },
                })
            } catch (cause) {
                if (current.signal.aborted) return
                fail(cause)
            }
        })()
    }

    const watchdog = setInterval(
        () => {
            if (disposed || controller === null) return
            if (quietAfterFirstValue && !hasValue) return
            if (Date.now() - lastValueAt > quietMs) {
                fail(
                    new Error(
                        'The stream went quiet and the connection was reset'
                    )
                )
            }
        },
        Math.max(1_000, Math.min(30_000, Math.floor(quietMs / 2)))
    )

    connect()

    return () => {
        disposed = true
        if (retryTimer !== null) clearTimeout(retryTimer)
        clearInterval(watchdog)
        cleanup()
    }
}

// ─── Logs ───────────────────────────────────────────────────────────────────

/**
 * Recent output plus every line the containers write from now on.
 *
 * With the default `close` pause this unsubscribes, so resuming starts a new live window
 * instead of replaying what the tab missed: there is no buffer on the runtime to replay from.
 * The release page asks for `freeze` instead, which keeps the connection open and flushes
 * buffered lines on resume.
 */
export function useServiceLogStream(
    serviceId: string,
    options: ServiceLogStreamOptions = {}
): ServiceLogWindow {
    const {
        deploymentId,
        containers,
        revision,
        enabled = true,
        pauseBehavior = 'close',
        historySince,
    } = options
    const containersKey = containerKey(containers)
    const readEnabled = enabled && serviceId !== ''
    const streamEnabled =
        readEnabled && (containers === undefined || containers.length > 0)

    const [lines, setLines] = useState<readonly ServiceObservabilityLogLine[]>(
        []
    )
    const [paused, setPausedState] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [retrying, setRetrying] = useState(false)
    const [streaming, setStreaming] = useState(false)
    const [reconnectNonce, setReconnectNonce] = useState(0)
    const pausedRef = useRef(false)
    const bufferRef = useRef<ServiceObservabilityLogLine[]>([])
    const linesRef = useRef<readonly ServiceObservabilityLogLine[]>([])

    useEffect(() => {
        linesRef.current = lines
    }, [lines])

    const setPaused = useCallback((next: boolean) => {
        pausedRef.current = next
        setPausedState(next)
        if (!next && bufferRef.current.length > 0) {
            const buffered = bufferRef.current
            bufferRef.current = []
            setLines((current) => mergeLines(current, buffered))
        }
    }, [])

    const query = useQuery({
        ...serviceConfigEndpoints.logs.queryOptions({
            input: {
                params: { serviceId },
                query: {
                    limit: 400,
                    // The read always lists every container of the deployment: the picker
                    // needs the full set even while only a subset is followed. The stream
                    // below is what narrows to `containers`.
                    ...(deploymentId === undefined ? {} : { deploymentId }),
                },
            },
        }),
        enabled: readEnabled,
        staleTime: Number.POSITIVE_INFINITY,
        refetchOnWindowFocus: false,
    })

    // A service's retained history comes from the runtime store, not from the
    // engine's in-memory tail: a line survives the replica that wrote it.
    const history = useQuery({
        ...serviceConfigEndpoints.logsHistory.queryOptions({
            input: {
                params: { serviceId },
                query: {
                    limit: 1_000,
                    ...(historySince === undefined
                        ? {}
                        : { since: historySince }),
                    ...(deploymentId === undefined ? {} : { deploymentId }),
                },
            },
        }),
        enabled: readEnabled,
        staleTime: 30_000,
        refetchOnWindowFocus: false,
    })
    const [olderCursor, setOlderCursor] = useState<string | null>(null)
    const [loadingOlder, setLoadingOlder] = useState(false)
    const [historyError, setHistoryError] = useState<string | null>(null)

    useEffect(() => {
        const page = history.data
        if (page === undefined) return
        // eslint-disable-next-line react-hooks/set-state-in-effect -- the persisted page replaces the previous window
        setOlderCursor(page.nextCursor)
        setLines((current) => mergeLines(page.lines, current))
    }, [history.data])

    // A new narrowing is a new window: the previous service's lines must not be attributed
    // to the new containers.
    useEffect(() => {
        bufferRef.current = []
        // eslint-disable-next-line react-hooks/set-state-in-effect -- the log stream resets its buffer when the stream key changes
        setOlderCursor(null)
        setLines([])
    }, [serviceId, deploymentId, containersKey])

    useEffect(() => {
        const seeded = query.data
        if (seeded === undefined) return
        if (pauseBehavior === 'freeze' && pausedRef.current) return
        const selected = selectedFromKey(containersKey)
        const seededLines =
            selected === null
                ? seeded.lines
                : seeded.lines.filter(
                      (line) =>
                          selected.has(line.containerId) ||
                          selected.has(line.containerName)
                  )

        setLines((current) => mergeLines(seededLines, current))
    }, [query.data, pauseBehavior, containersKey])

    // Reading the same scope again is what picks up containers that appeared during a
    // rollout; the revision is the page's reason, not a poll.
    const previousRevision = useRef(revision)
    const refetchRead = query.refetch
    useEffect(() => {
        if (!readEnabled || previousRevision.current === revision) return
        previousRevision.current = revision
        void refetchRead()
    }, [revision, refetchRead, readEnabled])

    const subscriptionPaused = pauseBehavior === 'close' && paused
    useEffect(() => {
        if (!streamEnabled || subscriptionPaused) return
        return followStream<ServiceObservabilityLogLine>({
            quietMs: LOG_QUIET_MS,
            open: (signal) =>
                serviceConfigEndpoints.logsStream.call(
                    {
                        params: { serviceId },
                        query: {
                            ...(deploymentId === undefined
                                ? {}
                                : { deploymentId }),
                            ...(containers === undefined ||
                            containers.length === 0
                                ? {}
                                : { containers: [...containers] }),
                        },
                    },
                    { signal }
                ),
            onValue: (line) => {
                if (pauseBehavior === 'freeze' && pausedRef.current) {
                    bufferRef.current = [...bufferRef.current, line].slice(
                        -MAX_LOG_LINES
                    )
                    return
                }
                setLines((current) => mergeLines(current, [line]))
            },
            onStatus: (status) => {
                setStreaming(status.streaming)
                setError(status.error)
                setRetrying(status.retrying)
            },
        })
    }, [
        serviceId,
        deploymentId,
        containersKey,
        containers,
        streamEnabled,
        subscriptionPaused,
        pauseBehavior,
        revision,
        reconnectNonce,
    ])

    return {
        lines,
        containers: query.data?.containers ?? [],
        serviceName: query.data?.serviceName ?? null,
        notChecked: query.data?.notChecked ?? [],
        denied: query.data?.denied ?? [],
        paused,
        setPaused,
        error,
        retrying,
        streaming,
        loading: readEnabled && query.isPending,
        readError: query.error === null ? null : messageOf(query.error),
        reconnect: () => {
            setReconnectNonce((current) => current + 1)
        },
        refresh: () => {
            void query.refetch()
            void history.refetch()
        },
        loadOlder: () => {
            if (olderCursor === null || loadingOlder) return
            setLoadingOlder(true)
            setHistoryError(null)
            void serviceConfigEndpoints.logsHistory
                .call({
                    params: { serviceId },
                    query: {
                        limit: 1_000,
                        before: new Date(olderCursor),
                        ...(deploymentId === undefined ? {} : { deploymentId }),
                    },
                })
                .then((page) => {
                    const current = linesRef.current
                    const merged = mergeLines(page.lines, current)
                    // A page the cap prunes immediately, or one that adds nothing, cannot be
                    // followed by another useful page: stop offering "Load older".
                    setOlderCursor(
                        merged.length > current.length ? page.nextCursor : null
                    )
                    setLines((latest) => mergeLines(page.lines, latest))
                })
                .catch((cause: unknown) => {
                    setHistoryError(messageOf(cause))
                })
                .finally(() => {
                    setLoadingOlder(false)
                })
        },
        loadingOlder,
        hasOlder: canLoadOlder(olderCursor, lines.length),
        atCap: lines.length >= MAX_LOG_LINES,
        maxLines: MAX_LOG_LINES,
        retentionFrom: history.data?.retentionFrom ?? null,
        historyError,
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
    /** The last stream error; null while connected. */
    error: string | null
    /** True while a retry is scheduled. */
    retrying: boolean
    streaming: boolean
    loading: boolean
    refetch: () => void
    reconnect: () => void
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
export function useServiceMetrics(
    serviceId: string,
    scope: ServiceObservabilityScope = {}
): ServiceMetricsWindow {
    const { deploymentId, containers, revision } = scope
    const containersKey = containerKey(containers)
    const emptySelection = containers?.length === 0
    const readEnabled = serviceId !== '' && !emptySelection

    const [samples, setSamples] = useState<
        readonly ServiceObservabilityMetricSample[]
    >([])
    const [error, setError] = useState<string | null>(null)
    const [retrying, setRetrying] = useState(false)
    const [streaming, setStreaming] = useState(false)
    const [reconnectNonce, setReconnectNonce] = useState(0)

    const query = useQuery({
        ...serviceConfigEndpoints.metrics.queryOptions({
            input: {
                params: { serviceId },
                query: {
                    ...(deploymentId === undefined ? {} : { deploymentId }),
                    ...(containers === undefined || containers.length === 0
                        ? {}
                        : { containers: [...containers] }),
                },
            },
        }),
        enabled: readEnabled,
        placeholderData: keepPreviousData,
    })

    useEffect(() => {
        // eslint-disable-next-line react-hooks/set-state-in-effect -- the metrics stream resets its buffer when the stream key changes
        setSamples([])
    }, [serviceId, deploymentId, containersKey])

    const previousRevision = useRef(revision)
    const refetchRead = query.refetch
    useEffect(() => {
        if (!readEnabled || previousRevision.current === revision) return
        previousRevision.current = revision
        void refetchRead()
    }, [revision, refetchRead, readEnabled])

    useEffect(() => {
        if (!readEnabled) return
        return followStream<ServiceObservabilityMetricSample>({
            quietMs: METRIC_QUIET_MS,
            quietAfterFirstValue: true,
            open: (signal) =>
                serviceConfigEndpoints.metricsStream.call(
                    {
                        params: { serviceId },
                        query: {
                            ...(deploymentId === undefined
                                ? {}
                                : { deploymentId }),
                            ...(containers === undefined ||
                            containers.length === 0
                                ? {}
                                : { containers: [...containers] }),
                        },
                    },
                    { signal }
                ),
            onValue: (sample) => {
                setSamples((current) =>
                    [...current, sample].slice(-MAX_METRIC_SAMPLES)
                )
            },
            onStatus: (status) => {
                setStreaming(status.streaming)
                setError(status.error)
                setRetrying(status.retrying)
            },
        })
    }, [
        serviceId,
        deploymentId,
        containersKey,
        containers,
        readEnabled,
        revision,
        reconnectNonce,
    ])

    const history = useMemo(() => aggregateMetricHistory(samples), [samples])

    return {
        snapshot: query.data,
        samples,
        history,
        error,
        retrying,
        streaming,
        loading: readEnabled && query.isPending,
        refetch: () => {
            void query.refetch()
        },
        reconnect: () => {
            setReconnectNonce((current) => current + 1)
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
