'use client'

import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'

import { orpc, orpcClient } from '@/lib/orpc'
import { useMutationToast } from '@/lib/use-mutation-toast'

import type { ReleaseListInput, ReleaseLogs } from '@deployer/bff-contracts'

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
        let cancelled = false
        cursor.current = null
        setLines([])
        setFailed(false)

        const run = async () => {
            while (!cancelled) {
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
                                if (cancelled) return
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
                                if (!cancelled) setFailed(true)
                                resolve()
                            },
                            complete: () => resolve(),
                        })
                    })
                } catch {
                    if (cancelled || controller.signal.aborted) return
                    setFailed(true)
                }
                setStreaming(false)
                if (cancelled) return
                await new Promise((resolve) => setTimeout(resolve, 1500))
            }
        }
        void run()
        return () => {
            cancelled = true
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
        let cancelled = false

        const run = async () => {
            try {
                setStreaming(true)
                const observable = await orpcClient.containers.metrics(
                    { query: { containerId } },
                    { signal: controller.signal }
                )
                observable.subscribe({
                    next: (event) => {
                        if (!cancelled) {
                            setSample({ cpu: event.cpu, memory: event.memory })
                        }
                    },
                    error: () => {
                        if (!cancelled) setStreaming(false)
                    },
                    complete: () => {
                        if (!cancelled) setStreaming(false)
                    },
                })
            } catch {
                if (!cancelled) setStreaming(false)
            }
        }
        void run()
        return () => {
            cancelled = true
            controller.abort()
        }
    }, [containerId, enabled])

    return {
        cpu: sample?.cpu ?? null,
        memory: sample?.memory ?? null,
        streaming,
    }
}
