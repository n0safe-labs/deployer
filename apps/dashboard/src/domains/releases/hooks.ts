'use client'

import { keepPreviousData, useMutation } from '@tanstack/react-query'
import { useEffect, useState } from 'react'

import type { ReleaseListInput, ReleaseLogs } from '@deployer/bff-contracts'

import { liveOrpc } from '@/lib/live-orpc'
import { orpc, orpcClient } from '@/lib/orpc'
import { useQuery } from '@/lib/query'
import { useMutationToast } from '@/lib/use-mutation-toast'

import { mergeReleaseLogLines } from './models'

/** Every releases query: invalidating it refreshes the ledger, a release, its logs and the queue. */
const ALL = [orpc.releases.key()] as const

/** A new release moves the Board's rows and counts as well as the ledger. */
const STARTED = [orpc.releases.key(), orpc.board.key()] as const

/**
 * The ledger, one filtered page. A new filter keeps the rows on screen while the next page
 * loads. It is a durable read: refreshed on open, after a write, or by the page's Refresh.
 */
export function useReleases(input: ReleaseListInput) {
    return useQuery({
        ...orpc.releases.list.queryOptions({ input: { query: input } }),
        placeholderData: keepPreviousData,
    })
}

/**
 * One release. The first read is what marks it in flight; after that the page reads it
 * again after an action or when the operator presses Refresh. The live log and usage
 * panels keep their own streams, so the detail itself is never polled.
 */
export function useRelease(id: string) {
    return useQuery({
        ...orpc.releases.get.queryOptions({ input: { params: { id } } }),
        placeholderData: keepPreviousData,
    })
}

/**
 * The newest lines of a settled release's log. An in-flight release is followed through
 * `useReleaseLogStream`; once it settles the log will not grow, so this is one read.
 */
export function useReleaseLogs(
    id: string,
    filter: { level?: 'debug' | 'info' | 'warn' | 'error'; phase?: string }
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
        placeholderData: keepPreviousData,
    })
}

/**
 * The runtime's deployment queue: waiting and running jobs, the retry-policy catalogue and the
 * per-source gaps. A durable snapshot read on open, after an action, or on Refresh.
 */
export function useReleaseQueue() {
    return useQuery({
        ...orpc.releases.queueSnapshot.queryOptions({
            input: { query: { limit: 100 } },
        }),
        placeholderData: keepPreviousData,
    })
}

export function useReleasePreviews(projectId: string | undefined) {
    return useQuery({
        ...orpc.releases.previews.queryOptions({
            input: { query: projectId === undefined ? {} : { projectId } },
        }),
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
 * The page keeps one connection open while the release moves; there is no poll and no
 * hand-written reconnect loop. TanStack owns the subscription: the stream's own cache is
 * updated as events arrive, a dropped connection rejects and is retried, and the latest
 * window is merged by id so a replay after a reconnect never duplicates a line. The
 * log-row id rides on every event, which is what makes that de-duplication exact.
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
    const query = useQuery<ReleaseLogs['lines'], Error, ReleaseLogs['lines']>({
        ...liveOrpc.releases.logStream.experimental_streamedObservableOptions({
            input: {
                params: { id },
                query: {
                    ...(filter.level === undefined
                        ? {}
                        : { level: filter.level }),
                    ...(filter.phase === undefined
                        ? {}
                        : { phase: filter.phase }),
                },
            },
            enabled,
            initialData: [],
            // The log stream is endless while the release is in flight: a clean end is a
            // dropped connection, not completion, so TanStack retries it.
            isComplete: () => false,
            retry: 3,
            refetchOnWindowFocus: false,
        }),
        select: (lines) => mergeReleaseLogLines([], lines),
    })

    return {
        lines: query.data ?? [],
        streaming: enabled && query.fetchStatus === 'fetching',
        failed: enabled && query.isError,
    }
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
