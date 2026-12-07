'use client'

import { keepPreviousData, useMutation } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'

import type { ReleaseListInput, ReleaseLogs } from '@deployer/bff-contracts'

import { orpc, orpcClient } from '@/lib/orpc'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/use-mutation-toast'

/** Every releases query: invalidating it refreshes the ledger, a release, its logs and the queue. */
const ALL = [orpc.releases.key()] as const

/** A new release moves the Board's rows and counts as well as the ledger. */
const STARTED = [orpc.releases.key(), orpc.board.key()] as const

/**
 * The ledger, one filtered page. A new filter keeps the rows on screen while the next page
 * loads. It refreshes on its own because releases move: a rollout lands while you watch.
 */
export function useReleases(input: ReleaseListInput) {
    return useQuery({
        ...orpc.releases.list.queryOptions({ input: { query: input } }),
        refetchInterval: 10_000,
        placeholderData: keepPreviousData,
    })
}

/** One release. Polled quickly while it moves, slowly once it has settled. */
export function useRelease(id: string) {
    return useQuery({
        ...orpc.releases.get.queryOptions({ input: { params: { id } } }),
        refetchInterval: (query) =>
            query.state.data?.inFlight === true ? 3_000 : 15_000,
        placeholderData: keepPreviousData,
    })
}

/**
 * The newest lines of a release's log. While the release is in flight the log is re-read every
 * two seconds (the runtime's own stream is not exposed through the edge); once it settles it
 * stops, and the last read stays on screen.
 */
export function useReleaseLogs(
    id: string,
    filter: { level?: 'debug' | 'info' | 'warn' | 'error'; phase?: string },
    live: boolean
) {
    return useQuery({
        ...orpc.releases.logs.queryOptions({
            input: {
                params: { id },
                query: {
                    limit: 300,
                    ...(filter.level === undefined
                        ? {}
                        : { level: filter.level }),
                    ...(filter.phase === undefined
                        ? {}
                        : { phase: filter.phase }),
                },
            },
        }),
        refetchInterval: live ? 2_000 : false,
        placeholderData: keepPreviousData,
    })
}

/**
 * Diagnose a failed release from its recorded error, recent logs and metadata.
 *
 * On demand, not polled: the answer is deterministic advice, and the button is
 * the only trigger. It is read-only — no retry or rollback is started here.
 */
export function useDiagnoseRelease() {
    return useMutation({
        ...orpc.releases.diagnose.mutationOptions(),
    })
}

/** Production releases waiting for a decision. */
export function useReleaseApprovals() {
    return useQuery({
        ...orpc.releases.approvals.queryOptions(),
        refetchInterval: 15_000,
        placeholderData: keepPreviousData,
    })
}

/**
 * The runtime's deployment queue: waiting and running jobs, the retry-policy catalogue and the
 * per-source gaps. Polled every five seconds because jobs move; the rows stay while the next
 * read loads.
 */
export function useReleaseQueue() {
    return useQuery({
        ...orpc.releases.queueSnapshot.queryOptions({
            input: { query: { limit: 100 } },
        }),
        refetchInterval: 5_000,
        placeholderData: keepPreviousData,
    })
}

export function useReleasePreviews(projectId: string | undefined) {
    return useQuery({
        ...orpc.releases.previews.queryOptions({
            input: { query: projectId === undefined ? {} : { projectId } },
        }),
        refetchInterval: 30_000,
        placeholderData: keepPreviousData,
    })
}

export function useReleaseInsights(range: '1d' | '3d' | '7d' | '30d' | '90d') {
    return useQuery({
        ...orpc.releases.insights.queryOptions({ input: { query: { range } } }),
        placeholderData: keepPreviousData,
    })
}

// ── Actions ─────────────────────────────────────────────────────────────────

/** Start a release of one service; `onStarted` gets the new release's id to open it. */
export function useTriggerRelease(
    options: { onStarted?: (id: string) => void } = {}
) {
    return useMutationToast({
        label: 'Start release',
        success: 'Release started',
        mutationFn: (input: {
            serviceId: string
            environmentId?: string
            branch?: string
            commitSha?: string
        }) => orpcClient.releases.trigger(input),
        invalidate: STARTED,
        onSuccess: (started) => options.onStarted?.(started.releaseId),
    })
}

export function useCancelRelease(options: { onDone?: () => void } = {}) {
    return useMutationToast({
        label: 'Cancel release',
        success: 'Release cancelled',
        mutationFn: (input: { id: string; reason?: string }) =>
            orpcClient.releases.cancel({
                params: { id: input.id },
                body:
                    input.reason === undefined ? {} : { reason: input.reason },
            }),
        invalidate: ALL,
        onSuccess: () => options.onDone?.(),
    })
}

export function useRetryRelease(
    options: { onStarted?: (id: string) => void } = {}
) {
    return useMutationToast({
        label: 'Retry release',
        success: 'Release retried',
        mutationFn: (input: { id: string }) =>
            orpcClient.releases.retry({ params: { id: input.id } }),
        invalidate: ALL,
        onSuccess: (started) => options.onStarted?.(started.id),
    })
}

export function useRollbackRelease(
    options: { onStarted?: (id: string) => void } = {}
) {
    return useMutationToast({
        label: 'Roll back release',
        success: 'Rolled back',
        mutationFn: (input: {
            id: string
            targetId: string
            reason?: string
        }) =>
            orpcClient.releases.rollback({
                params: { id: input.id },
                body: {
                    targetId: input.targetId,
                    ...(input.reason === undefined
                        ? {}
                        : { reason: input.reason }),
                },
            }),
        invalidate: ALL,
        onSuccess: (started) => options.onStarted?.(started.id),
    })
}

export function useApproveRelease(options: { onDone?: () => void } = {}) {
    return useMutationToast({
        label: 'Approve release',
        success: 'Release approved',
        mutationFn: (input: { id: string; comment?: string }) =>
            orpcClient.releases.approve({
                params: { id: input.id },
                body:
                    input.comment === undefined
                        ? {}
                        : { comment: input.comment },
            }),
        invalidate: ALL,
        onSuccess: () => options.onDone?.(),
    })
}

export function useRejectRelease(options: { onDone?: () => void } = {}) {
    return useMutationToast({
        label: 'Reject release',
        success: 'Release rejected',
        mutationFn: (input: { id: string; reason: string }) =>
            orpcClient.releases.reject({
                params: { id: input.id },
                body: { reason: input.reason },
            }),
        invalidate: ALL,
        onSuccess: () => options.onDone?.(),
    })
}

export function useProbeRelease() {
    return useMutationToast({
        label: 'Check health',
        success: (probe) =>
            probe.ok ? 'Health check passed' : 'Health check failed',
        mutationFn: (input: { id: string }) =>
            orpcClient.releases.probe({ params: { id: input.id } }),
        invalidate: ALL,
    })
}

/** Reads the whole log and hands the browser a file. The toast says when the file was cut. */
export function useDownloadReleaseLogs() {
    return useMutationToast({
        label: 'Download logs',
        success: (file) =>
            file.truncated
                ? 'Log downloaded, cut at the limit'
                : 'Log downloaded',
        mutationFn: async (input: { id: string }) => {
            const file = await orpcClient.releases.logsDownload({
                params: { id: input.id },
            })
            const url = URL.createObjectURL(
                new Blob([file.content], { type: 'text/plain;charset=utf-8' })
            )
            const link = document.createElement('a')
            link.href = url
            link.download = file.filename
            document.body.appendChild(link)
            link.click()
            link.remove()
            URL.revokeObjectURL(url)
            return file
        },
    })
}

export function useExtendPreview() {
    return useMutationToast({
        label: 'Extend preview',
        success: 'Preview extended',
        mutationFn: (input: { id: string; hours: number }) =>
            orpcClient.releases.previewExtend({
                params: { id: input.id },
                body: { hours: input.hours },
            }),
        invalidate: ALL,
    })
}

export function useDestroyPreview() {
    return useMutationToast({
        label: 'Destroy preview',
        success: 'Preview destroyed',
        mutationFn: (input: { id: string }) =>
            orpcClient.releases.previewDestroy({
                params: { id: input.id },
                body: {},
            }),
        invalidate: ALL,
    })
}

/**
 * One release's log as it is written (SSE).
 *
 * The page keeps one connection open and appends; there is no poll. Each event carries
 * its log row id, so a reconnect resumes from the last line seen (`afterId`, and
 * `Last-Event-ID` when the transport carries it). A dropped connection is retried after
 * a short pause with the same cursor, so nothing is lost by a proxy timeout.
 */
export function useReleaseLogStream(
    id: string,
    filter: { level?: 'debug' | 'info' | 'warn' | 'error'; phase?: string },
    enabled: boolean
): {
    lines: ReleaseLogs['lines']
    streaming: boolean
    failed: boolean
} {
    const [lines, setLines] = useState<ReleaseLogs['lines']>([])
    const [streaming, setStreaming] = useState(false)
    const [failed, setFailed] = useState(false)
    const cursor = useRef<string | null>(null)
    const level = filter.level
    const phase = filter.phase

    useEffect(() => {
        if (!enabled) return
        const controller = new AbortController()
        cursor.current = null
        // eslint-disable-next-line react-hooks/set-state-in-effect -- the log stream resets its buffer when the stream key changes
        setLines([])
        setFailed(false)

        const run = async () => {
            while (!controller.signal.aborted) {
                try {
                    setStreaming(true)
                    const observable = await orpcClient.releases.logStream(
                        {
                            params: { id },
                            query: {
                                ...(level === undefined ? {} : { level }),
                                ...(phase === undefined ? {} : { phase }),
                                ...(cursor.current === null
                                    ? {}
                                    : { afterId: cursor.current }),
                            },
                        },
                        { signal: controller.signal }
                    )
                    await new Promise<void>((resolve) => {
                        observable.subscribe({
                            next: (event) => {
                                if (controller.signal.aborted) return
                                setFailed(false)
                                cursor.current = event.id
                                setLines((previous) =>
                                    previous.some(
                                        (line) => line.id === event.id
                                    )
                                        ? previous
                                        : [...previous, event].slice(-1000)
                                )
                            },
                            error: () => {
                                if (!controller.signal.aborted) setFailed(true)
                                resolve()
                            },
                            complete: () => {
                                resolve()
                            },
                        })
                    })
                } catch {
                    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- the cleanup aborts the controller after this async body; TypeScript cannot see the cross-closure mutation
                    if (controller.signal.aborted) return
                    setFailed(true)
                }
                setStreaming(false)
                // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- the cleanup aborts the controller after this async body; TypeScript cannot see the cross-closure mutation
                if (controller.signal.aborted) return
                await new Promise((resolve) => setTimeout(resolve, 1500))
            }
        }
        void run()
        return () => {
            controller.abort()
        }
    }, [id, level, phase, enabled])

    return { lines, streaming, failed }
}

/**
 * A container's live usage (CPU, memory) while a release is being rolled out.
 * One stream, no poll; the latest sample is what the panel shows.
 */
export function useLiveUsage(
    containerId: string | null,
    enabled: boolean
): {
    cpu: number | null
    memory: number | null
    streaming: boolean
} {
    const [sample, setSample] = useState<{
        cpu: number
        memory: number
    } | null>(null)
    const [streaming, setStreaming] = useState(false)

    useEffect(() => {
        if (!enabled || containerId === null) return
        const controller = new AbortController()

        const run = async () => {
            try {
                setStreaming(true)
                const observable = await orpcClient.containers.metrics(
                    { query: { containerId } },
                    { signal: controller.signal }
                )
                observable.subscribe({
                    next: (event) => {
                        if (!controller.signal.aborted) {
                            setSample({ cpu: event.cpu, memory: event.memory })
                        }
                    },
                    error: () => {
                        if (!controller.signal.aborted) setStreaming(false)
                    },
                    complete: () => {
                        if (!controller.signal.aborted) setStreaming(false)
                    },
                })
            } catch {
                if (!controller.signal.aborted) setStreaming(false)
            }
        }
        void run()
        return () => {
            controller.abort()
        }
    }, [containerId, enabled])

    return {
        cpu: sample?.cpu ?? null,
        memory: sample?.memory ?? null,
        streaming,
    }
}
