'use client'

import {
    keepPreviousData,
    useMutation,
    useQueryClient,
} from '@tanstack/react-query'
import { useEffect, useState } from 'react'

import type {
    ReleaseCanaryResult,
    ReleaseInsightGrouping,
    ReleaseListInput,
    ReleaseLogs,
    ReleaseQueuePolicyWriteInput,
} from '@deployer/bff-contracts'

import { wrapWithInvalidations } from '@/lib/query/invalidation/invalidation'
import { liveOrpc } from '@/lib/query/live-orpc'
import { orpcClient } from '@/lib/orpc'
import { useQuery } from '@/lib/query/tanstack'
import { useMutationToast } from '@/lib/query/use-mutation-toast'

import { downloadText } from './download'
import { releasesEndpoints } from './endpoints'
import { releasesInvalidations } from './invalidations'
import { mergeReleaseLogLines, releaseQueueJob } from './models'

/**
 * The ledger, one filtered page. A new filter keeps the rows on screen while the next page
 * loads. It is a durable read: refreshed on open, after a write, or by the page's Refresh.
 */
export function useReleases(input: ReleaseListInput) {
    return useQuery({
        ...releasesEndpoints.list.queryOptions({ input: { query: input } }),
        placeholderData: keepPreviousData,
    })
}

/**
 * One release. While it is in flight the detail refreshes itself so the page reaches the
 * settled state without a manual Refresh; a settled release is never polled. `settledAt`
 * changes the moment this read first sees it settle, which is the page's reason to re-read
 * derived data (its logs and its replicas) instead of keeping an in-flight snapshot.
 */
export function useRelease(id: string) {
    const query = useQuery({
        ...releasesEndpoints.get.queryOptions({ input: { params: { id } } }),
        // No keepPreviousData: the release id is the identity of this query. Keeping the
        // previous release's data while the next one loads let header actions submit the
        // PREVIOUS release id after navigating. A skeleton for the new id is correct.
        refetchInterval: (query) =>
            query.state.data?.inFlight === true ? 10_000 : false,
    })

    const release = query.data
    return {
        ...query,
        /**
         * When the deployment settled according to this read, or null while it moves. The
         * status is the fallback for a record whose end time was not written.
         */
        settledAt:
            release === undefined || release.inFlight
                ? null
                : (release.finishedAt ?? release.status),
    }
}

/**
 * The newest lines of a settled release's log. An in-flight release is followed through
 * `useReleaseLogStream`; once it settles the log will not grow, so this is one read, enabled
 * only after the release stops moving. Enabling it is what refreshes the panel on settle.
 */
export function useReleaseLogs(
    id: string,
    filter: { level?: 'debug' | 'info' | 'warn' | 'error'; phase?: string },
    enabled = true
) {
    return useQuery({
        ...releasesEndpoints.logs.queryOptions({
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
        enabled,
        placeholderData: keepPreviousData,
    })
}

/**
 * One release's passport: the sealed manifest, its timeline, attempts and the
 * comparison against the previous successful release. Read on open, not polled —
 * the seal does not change, so the sheet re-reads only when it is opened again.
 */
/**
 * D01 Feature 3: what cancel, retry and rollback would do on this release,
 * judged server-side from the release's own facts. Read on open and after an
 * action invalidates the releases scope — never polled: the facts change only
 * when a write changes them.
 */
export function useReleaseActionCentre(id: string) {
    return useQuery({
        ...releasesEndpoints.actionCentre.queryOptions({
            input: { params: { id } },
        }),
    })
}

export function useReleasePassport(id: string, options: { enabled: boolean }) {
    return useQuery({
        ...releasesEndpoints.passport.queryOptions({
            input: { params: { id } },
        }),
        enabled: options.enabled,
    })
}

/**
 * One release's node-step timeline: what the runtime recorded stage by stage.
 * Read on open like the passport — stages the runtime never recorded stay
 * `not_recorded`, so there is nothing to poll for (a recorded stage does not
 * change once the release settles, and an in-flight one's page refreshes on
 * the release read, not here).
 */
export function useReleaseTimeline(
    id: string,
    options: { enabled?: boolean } = {}
) {
    return useQuery({
        ...releasesEndpoints.timeline.queryOptions({
            input: { params: { id } },
        }),
        enabled: options.enabled ?? true,
    })
}

/**
 * Two releases of one service, stage by stage. Enabled only when the other
 * release is chosen (a non-empty id) and the caller asks — the compare sheet
 * passes its open state, so a closed sheet never reads.
 */
export function useTimelineComparison(
    id: string,
    otherId: string | null,
    options: { enabled?: boolean } = {}
) {
    const chosen = otherId !== null && otherId !== ''
    return useQuery({
        ...releasesEndpoints.compare.queryOptions({
            input: { params: { id, otherId: otherId ?? '' } },
        }),
        enabled: (options.enabled ?? true) && chosen,
    })
}

/** What a redeploy from the recorded source would reuse/rebuild, or why it refuses. Read on open. */
export function useRedeployPlan(id: string, enabled: boolean) {
    return useQuery({
        ...releasesEndpoints.redeployPlan.queryOptions({
            input: { params: { id } },
        }),
        enabled,
    })
}

/**
 * Diagnose a failed release from its recorded error, recent logs and metadata.
 *
 * On demand, not polled: the answer is deterministic advice, and the button is
 * the only trigger. It is read-only — no retry or rollback is started here.
 */
export function useDiagnoseRelease() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        releasesEndpoints,
        releasesInvalidations,
        qc
    )
    return useMutation(enhanced.diagnose.mutationOptions())
}

/** Production releases waiting for a decision. */
export function useReleaseApprovals() {
    return useQuery({
        ...releasesEndpoints.approvals.queryOptions(),
        placeholderData: keepPreviousData,
    })
}

/**
 * The runtime's deployment queue: waiting and running jobs, the retry-policy catalogue and the
 * per-source gaps. A durable snapshot read on open, after an action, or on Refresh.
 */
export function useReleaseQueue() {
    return useQuery({
        ...releasesEndpoints.queueSnapshot.queryOptions({
            input: { query: { limit: 100 } },
        }),
        placeholderData: keepPreviousData,
    })
}

/** Version-guarded save of one queue retry policy; a stale revision fails on the server. */
export function useUpdateQueueRetryPolicy() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        releasesEndpoints,
        releasesInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Save retry policy',
        success: 'Retry policy saved',
        mutationFn: (input: {
            policyId: string
            body: ReleaseQueuePolicyWriteInput
        }) =>
            releasesEndpoints.queueUpdateRetryPolicy.call({
                params: { policyId: input.policyId },
                body: input.body,
            }),
        onSuccess: enhanced.queueUpdateRetryPolicy.withInvalidationOnSuccess(
            () => undefined
        ),
    })
}

/**
 * The queue row for one release, read only while it is in flight.
 *
 * The snapshot is the same read the queue page uses; `readable` lies beside the job so the
 * detail can say "not in the snapshot" only when the queue actually answered. A caller who
 * may not read the platform queue gets `readable: false`, not an empty queue.
 */
export function useReleaseQueueJob(releaseId: string, enabled: boolean) {
    return useQuery({
        ...releasesEndpoints.queueSnapshot.queryOptions({
            input: { query: { limit: 100 } },
        }),
        enabled,
        placeholderData: keepPreviousData,
        select: (snapshot) => ({
            job: releaseQueueJob(snapshot.jobs, releaseId),
            readable:
                !snapshot.denied.includes('queue') &&
                !snapshot.notChecked.includes('queue'),
        }),
    })
}

export function useReleasePreviews(projectId: string | undefined) {
    return useQuery({
        ...releasesEndpoints.previews.queryOptions({
            input: { query: projectId === undefined ? {} : { projectId } },
        }),
        placeholderData: keepPreviousData,
    })
}

/**
 * The insights read, folded on the grouping the screen chose. A new range or grouping
 * keeps the previous answer on screen while the next one loads. A bare range still asks
 * for the default `service` fold, for the older callers that never had the control.
 */
export function useReleaseInsights(
    input:
        | {
              range: '1d' | '3d' | '7d' | '30d' | '90d'
              groupBy: ReleaseInsightGrouping
          }
        | '1d'
        | '3d'
        | '7d'
        | '30d'
        | '90d'
) {
    const query =
        typeof input === 'string'
            ? { range: input, groupBy: 'service' as const }
            : input
    return useQuery({
        ...releasesEndpoints.insights.queryOptions({
            input: { query },
        }),
        placeholderData: keepPreviousData,
    })
}

/**
 * Build the current window's CSV on the server and hand the browser the file it answered.
 *
 * The page never re-serialises the rows it holds: the server that answered the chart
 * answers the export, so the file and the screen cannot disagree.
 */
export function useExportReleaseInsights() {
    return useMutationToast({
        label: 'Export CSV',
        success: (file) =>
            `${String(file.rows)} row${file.rows === 1 ? '' : 's'} exported`,
        mutationFn: async (input: {
            range: '1d' | '3d' | '7d' | '30d' | '90d'
        }) => {
            const file = await releasesEndpoints.insightsCsv.call({
                query: { range: input.range },
            })
            downloadText(file.filename, file.contentType, file.content)
            return file
        },
    })
}

// ── Actions ─────────────────────────────────────────────────────────────────

/** Start a release of one service; `onStarted` gets the new release's id to open it. */
export function useTriggerRelease(
    options: { onStarted?: (id: string) => void } = {}
) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        releasesEndpoints,
        releasesInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Start deployment',
        success: 'Deployment started',
        mutationFn: (input: {
            serviceId: string
            /** Required: the runtime rejects a trigger that names no environment. */
            environmentId: string
            branch?: string
            commitSha?: string
        }) => releasesEndpoints.trigger.call(input),
        onSuccess: enhanced.trigger.withInvalidationOnSuccess((started) =>
            options.onStarted?.((started as { releaseId: string }).releaseId)
        ),
    })
}

/**
 * Resolve a release without starting it: the runtime's source/image/env/routes
 * and its approval, freeze and scan verdicts. A read, so it never invalidates.
 */
export function useDryRunRelease() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        releasesEndpoints,
        releasesInvalidations,
        qc
    )
    return useMutation(enhanced.dryRun.mutationOptions())
}

/**
 * D01 Feature 2: judge a replica count before applying it. A POST because the
 * target travels in the body, but a read — the runtime writes nothing and
 * proves read access — so it invalidates nothing and is never automatic: it
 * runs only when the operator asks for a preview of the count in the box.
 */
export function useScalePreviewRelease() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        releasesEndpoints,
        releasesInvalidations,
        qc
    )
    return useMutation(enhanced.scalePreview.mutationOptions())
}

/**
 * D01 Feature 2: scale the service to a count the preview allowed. The
 * runtime re-judges every guardrail on the write; its refusal reaches the
 * operator unchanged.
 */
export function useScaleApplyRelease(options: { onDone?: () => void } = {}) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        releasesEndpoints,
        releasesInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Scale replicas',
        success: (result) => result.message,
        mutationFn: (input: { serviceId: string; replicas: number }) =>
            releasesEndpoints.scaleApply.call({
                params: { serviceId: input.serviceId },
                body: { replicas: input.replicas },
            }),
        onSuccess: enhanced.scaleApply.withInvalidationOnSuccess(() =>
            options.onDone?.()
        ),
    })
}

/** Advance or abort the live canary ramp. The runtime accepts both only while it runs. */
export function useCanaryRelease(options: { onDone?: () => void } = {}) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        releasesEndpoints,
        releasesInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Canary',
        success: (result: ReleaseCanaryResult) =>
            result.action === 'promote'
                ? 'Canary advanced'
                : 'Canary aborted; the previous version keeps serving',
        mutationFn: (input: {
            id: string
            action: 'promote' | 'abort'
            reason?: string
        }) =>
            releasesEndpoints.canary.call({
                params: { id: input.id },
                body: {
                    action: input.action,
                    ...(input.reason === undefined
                        ? {}
                        : { reason: input.reason }),
                },
            }),
        onSuccess: enhanced.canary.withInvalidationOnSuccess(() =>
            options.onDone?.()
        ),
    })
}

export function useCancelRelease(options: { onDone?: () => void } = {}) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        releasesEndpoints,
        releasesInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Cancel deployment',
        success: 'Deployment cancelled',
        mutationFn: (input: { id: string; reason?: string }) =>
            releasesEndpoints.cancel.call({
                params: { id: input.id },
                body:
                    input.reason === undefined ? {} : { reason: input.reason },
            }),
        onSuccess: enhanced.cancel.withInvalidationOnSuccess(() =>
            options.onDone?.()
        ),
    })
}

export function useRetryRelease(
    options: { onStarted?: (id: string) => void } = {}
) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        releasesEndpoints,
        releasesInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Retry deployment',
        success: 'Deployment retried',
        mutationFn: (input: { id: string }) =>
            releasesEndpoints.retry.call({ params: { id: input.id } }),
        onSuccess: enhanced.retry.withInvalidationOnSuccess((started) =>
            options.onStarted?.((started as { id: string }).id)
        ),
    })
}

export function useRollbackRelease(
    options: { onStarted?: (id: string) => void } = {}
) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        releasesEndpoints,
        releasesInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Roll back deployment',
        success: 'Rolled back',
        mutationFn: (input: {
            id: string
            targetId: string
            reason?: string
        }) =>
            releasesEndpoints.rollback.call({
                params: { id: input.id },
                body: {
                    targetId: input.targetId,
                    ...(input.reason === undefined
                        ? {}
                        : { reason: input.reason }),
                },
            }),
        onSuccess: enhanced.rollback.withInvalidationOnSuccess((started) =>
            options.onStarted?.((started as { id: string }).id)
        ),
    })
}

/**
 * Queue a release again from its sealed manifest. Nothing is rebuilt: the runtime
 * copies the sealed plan and starts a new release, whose id `onStarted` opens.
 */
export function useReplayRelease(
    options: { onStarted?: (id: string) => void } = {}
) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        releasesEndpoints,
        releasesInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Replay deployment',
        success: 'Replay requested',
        mutationFn: (input: { id: string; reason?: string }) =>
            releasesEndpoints.replay.call({
                params: { id: input.id },
                body:
                    input.reason === undefined ? {} : { reason: input.reason },
            }),
        onSuccess: enhanced.replay.withInvalidationOnSuccess((started) =>
            options.onStarted?.((started as { id: string }).id)
        ),
    })
}

/**
 * Queue a fresh release from this release's recorded source (the pinned
 * commit or the stored upload), unlike a replay which reuses the sealed
 * build. `onStarted` gets the new release's id to open it.
 */
export function useRedeployRelease(
    options: { onStarted?: (id: string) => void } = {}
) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        releasesEndpoints,
        releasesInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Redeploy from source',
        success: 'Redeploy queued',
        mutationFn: (input: { id: string; reason?: string }) =>
            releasesEndpoints.redeploy.call({
                params: { id: input.id },
                body:
                    input.reason === undefined ? {} : { reason: input.reason },
            }),
        onSuccess: enhanced.redeploy.withInvalidationOnSuccess((started) =>
            options.onStarted?.(started.id)
        ),
    })
}

export function useApproveRelease(options: { onDone?: () => void } = {}) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        releasesEndpoints,
        releasesInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Approve deployment',
        // A quorum gate can stay parked after this vote: only the server's answer says
        // whether the deployment actually starts.
        success: (result) =>
            result.approvalStatus === 'approved'
                ? 'Deployment approved'
                : result.approvalStatus === 'pending'
                  ? 'Approval recorded — waiting for the remaining approvers'
                  : 'Deployment approval updated',
        mutationFn: (input: { id: string; comment?: string }) =>
            releasesEndpoints.approve.call({
                params: { id: input.id },
                body:
                    input.comment === undefined
                        ? {}
                        : { comment: input.comment },
            }),
        onSuccess: enhanced.approve.withInvalidationOnSuccess(() =>
            options.onDone?.()
        ),
    })
}

export function useRejectRelease(options: { onDone?: () => void } = {}) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        releasesEndpoints,
        releasesInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Reject deployment',
        success: (result) =>
            result.approvalStatus === 'rejected'
                ? 'Deployment rejected'
                : 'Deployment approval updated',
        mutationFn: (input: { id: string; reason: string }) =>
            releasesEndpoints.reject.call({
                params: { id: input.id },
                body: { reason: input.reason },
            }),
        onSuccess: enhanced.reject.withInvalidationOnSuccess(() =>
            options.onDone?.()
        ),
    })
}

/**
 * Release a deployment without the approvals the gate still needs. The runtime
 * decides who may: `canBreakGlass` on the approval (or a platform operator) is the
 * only gate this screen honours.
 */
export function useBreakGlassRelease(options: { onDone?: () => void } = {}) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        releasesEndpoints,
        releasesInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Break glass',
        // The gate can refuse to release the deployment: say what the server recorded,
        // not that the deployment started.
        success: (result) =>
            result.approvalStatus === 'approved'
                ? 'Deployment released with break glass'
                : 'Break glass recorded — the deployment stays stopped',
        mutationFn: (input: { id: string; reason: string }) =>
            releasesEndpoints.breakGlass.call({
                params: { id: input.id },
                body: { reason: input.reason },
            }),
        onSuccess: enhanced.breakGlass.withInvalidationOnSuccess(() =>
            options.onDone?.()
        ),
    })
}

export function useProbeRelease() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        releasesEndpoints,
        releasesInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Check health',
        success: (probe) =>
            probe.ok ? 'Health check passed' : 'Health check failed',
        mutationFn: (input: { id: string }) =>
            releasesEndpoints.probe.call({ params: { id: input.id } }),
        onSuccess: enhanced.probe.withInvalidationOnSuccess(() => undefined),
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
            const file = await releasesEndpoints.logsDownload.call({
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
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        releasesEndpoints,
        releasesInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Extend preview',
        success: 'Preview extended',
        mutationFn: (input: { id: string; hours: number }) =>
            releasesEndpoints.previewExtend.call({
                params: { id: input.id },
                body: { hours: input.hours },
            }),
        onSuccess: enhanced.previewExtend.withInvalidationOnSuccess(
            () => undefined
        ),
    })
}

export function useDestroyPreview() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        releasesEndpoints,
        releasesInvalidations,
        qc
    )
    return useMutationToast({
        label: 'Destroy preview',
        success: 'Preview destroyed',
        mutationFn: (input: { id: string }) =>
            releasesEndpoints.previewDestroy.call({
                params: { id: input.id },
                body: {},
            }),
        onSuccess: enhanced.previewDestroy.withInvalidationOnSuccess(
            () => undefined
        ),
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
            // SSE comments do not reset the client's inactivity watchdog, so a quiet build
            // must be allowed a generous window before it is treated as a dead socket.
            inactivityTimeoutMs: 600_000,
            retry: Infinity,
            retryDelay: (attempt) => Math.min(15_000, 1_000 * 2 ** attempt),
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
