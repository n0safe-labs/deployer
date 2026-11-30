'use client'

/**
 * Hooks for Jobs (a project's scheduled and background work) and the deployment queue.
 *
 * REAL: the releases in flight (`orpc.releases.list`, statuses queued, building, deploying) and
 * the project's services. MOCK: everything the runtime queue and a scheduler would report. Each
 * mock hook keeps the shape of the real one, so swapping is a change to its body (marked
 * `// REAL:` where a procedure would go).
 */

import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMemo } from 'react'

import { useTree } from '@/domains/tree/store'
import { orpc } from '@/lib/orpc'
import { series, int, rng } from '@/mocks/random'
import { useStore } from '@/mocks/store'
import { useMockMutation, useMockQuery } from '@/mocks/use-mock'

import {
    buildJobRows,
    buildQueueSnapshot,
    buildRuns,
    createJob,
    deadLettersStore,
    deleteJob,
    finishRun,
    jobsStore,
    limitsStore,
    policiesStore,
    replicaOverrides,
    SAMPLE_WORKERS,
    setJobEnabled,
    startRun,
    updateJob,
    type QueueSnapshot,
} from './mock-data'
import type {
    DeadLetter,
    JobDraft,
    JobRun,
    QueueLimits,
    RetryPolicy,
    ScheduledJob,
    ScheduledJobRow,
    WorkerRow,
} from './types'

import type { ReleaseRow } from '@deployer/bff-contracts'

// ── Project: scheduled jobs ─────────────────────────────────────────────────

/** REAL: a `jobs.list` procedure. */
export function useScheduledJobs(projectId: string) {
    return useMockQuery<ScheduledJobRow[]>(
        ['jobs', 'list', projectId],
        () => buildJobRows(projectId),
        { refetchInterval: 10_000 }
    )
}

/** REAL: a `jobs.runs` procedure; `jobId: null` is every job of the project. */
export function useJobRuns(projectId: string, jobId: string | null) {
    return useMockQuery<JobRun[]>(
        ['jobs', 'runs', projectId, jobId ?? 'all'],
        () => buildRuns(projectId, jobId),
        { refetchInterval: 10_000 }
    )
}

export function useSaveJob(projectId: string, options: { onDone?: () => void } = {}) {
    return useMockMutation<{ id: string | null; draft: JobDraft }, ScheduledJob | null>({
        label: 'Save job',
        success: (_job, { id }) => (id === null ? 'Job created' : 'Job saved'),
        run: ({ id, draft }) => {
            if (id === null) return createJob(projectId, draft)
            updateJob(id, draft)
            return null
        },
        invalidate: [['jobs']],
        onSuccess: () => options.onDone?.(),
    })
}

export function useToggleJob() {
    return useMockMutation<{ id: string; enabled: boolean }>({
        label: 'Change job',
        success: (_data, { enabled }) => (enabled ? 'Job resumed' : 'Job paused'),
        run: ({ id, enabled }) => {
            setJobEnabled(id, enabled)
        },
        invalidate: [['jobs']],
        latency: 200,
    })
}

export function useDeleteJob() {
    return useMockMutation<{ id: string }>({
        label: 'Delete job',
        success: 'Job deleted',
        run: ({ id }) => {
            deleteJob(id)
        },
        invalidate: [['jobs']],
    })
}

/** A manual run: it appears as running at once and settles a few seconds later. */
export function useRunNow() {
    const queryClient = useQueryClient()
    return useMockMutation<{ id: string }, JobRun>({
        label: 'Run now',
        success: 'Run started',
        run: ({ id }) => startRun(id),
        invalidate: [['jobs']],
        latency: 250,
        onSuccess: (run) => {
            setTimeout(() => {
                finishRun(run.id)
                void queryClient.invalidateQueries({ queryKey: ['mock', 'jobs'] })
            }, 6_000)
        },
    })
}

/** Names of the project's services, for the job form. Falls back to sample names. */
export function useServiceNames(projectId: string): string[] {
    const { state } = useTree()
    const names = state.services.filter((service) => service.projectId === projectId).map((service) => service.name)
    return names.length > 0 ? names : ['api', 'worker']
}

/** The job a run belongs to, from the same store the list reads. */
export function useJobById(id: string | null): ScheduledJob | undefined {
    const jobs = useStore(jobsStore)
    return id === null ? undefined : jobs.find((job) => job.id === id)
}

// ── Project: background workers ─────────────────────────────────────────────

/**
 * The project's worker services. REAL: the services with `type === 'worker'`. MOCK: queue depth
 * and throughput. A project without a worker service shows two sample workers, marked as such.
 */
export function useWorkers(_projectId: string) {
    const overrides = useStore(replicaOverrides)

    const rows = useMemo<WorkerRow[]>(() => {
        // The tree does not carry a component's runner kind yet, so workers stay sample data.
        const real: WorkerRow[] = []
        const base =
            real.length > 0
                ? real
                : SAMPLE_WORKERS.map((worker) => ({ ...worker, source: 'sample' as const }))
        return base.map((worker) => {
            const replicas = overrides[worker.id] ?? worker.replicas
            const random = rng(`${worker.id}:worker`)
            const trend = series(`${worker.id}:depth`, 16, { base: 9, swing: 6, jitter: 3, min: 0 }).map(Math.round)
            const depth = replicas === 0 ? (trend[trend.length - 1] ?? 0) + 12 : (trend[trend.length - 1] ?? 0)
            return {
                id: worker.id,
                name: worker.name,
                replicas,
                queueDepth: depth,
                oldestJobSeconds: replicas === 0 ? int(random, 300, 900) : int(random, 1, 40),
                processedPerMinute: replicas * int(random, 18, 60),
                source: worker.source,
                depthTrend: replicas === 0 ? [...trend.slice(0, -1), depth] : trend,
            }
        })
    }, [overrides])

    return {
        rows,
        isPending: false,
        isError: false,
        refetch: () => {},
    }
}

/** REAL: the service's replica count through the runtime. */
export function useScaleWorker() {
    return useMockMutation<{ id: string; replicas: number; name: string }>({
        label: 'Scale workers',
        success: (_data, { name, replicas }) =>
            replicas === 0
                ? `${name} stopped`
                : `${name} set to ${String(replicas)} ${replicas === 1 ? 'replica' : 'replicas'}`,
        run: ({ id, replicas }) => {
            replicaOverrides.update((all) => ({ ...all, [id]: replicas }))
        },
        latency: 300,
    })
}

// ── Releases: the queue ─────────────────────────────────────────────────────

function inFlightQuery(status: 'queued' | 'building' | 'deploying') {
    return {
        ...orpc.releases.list.queryOptions({
            input: { query: { status, sortBy: 'createdAt', sortDirection: 'asc', limit: 100 } },
        }),
        refetchInterval: 5_000,
        placeholderData: keepPreviousData,
    }
}

/**
 * REAL: the releases the platform is working on or has lined up, read as three filtered lists
 * (the procedure takes one status at a time) every five seconds.
 */
export function useQueueReleases() {
    const queued = useQuery(inFlightQuery('queued'))
    const building = useQuery(inFlightQuery('building'))
    const deploying = useQuery(inFlightQuery('deploying'))
    const all = [queued, building, deploying]
    const labelled = [
        { name: 'queued releases', query: queued },
        { name: 'running builds', query: building },
        { name: 'running rollouts', query: deploying },
    ]

    const rows: ReleaseRow[] = all.flatMap((query) => query.data?.items ?? [])
    return {
        rows,
        updatedAt: Math.max(0, ...all.map((query) => query.dataUpdatedAt)),
        isPending: all.some((query) => query.isPending),
        isFetching: all.some((query) => query.isFetching),
        /** Nothing could be read at all. */
        failed: all.every((query) => query.isError && query.data === undefined),
        /** Some lists could not be read: the page names them rather than showing fewer rows silently. */
        unread: labelled
            .filter(({ query }) => query.isError && query.data === undefined)
            .map(({ name }) => name),
        refetch: () => {
            for (const query of all) void query.refetch()
        },
    }
}

/** The real in-flight releases joined with the mock queue internals. */
export function useQueueSnapshot() {
    const releases = useQueueReleases()
    const limits = useQueueLimits()
    const policies = usePolicies()

    const snapshot = useMemo<QueueSnapshot>(
        () =>
            buildQueueSnapshot(
                releases.rows,
                policies.data ?? policiesStore.get(),
                limits.data ?? limitsStore.get(),
                releases.updatedAt
            ),
        [releases.rows, releases.updatedAt, policies.data, limits.data]
    )
    return { ...releases, snapshot, limits: limits.data ?? limitsStore.get() }
}

/** REAL: runtime queue settings. */
export function useQueueLimits() {
    return useMockQuery<QueueLimits>(['jobs', 'limits'], () => ({ ...limitsStore.get() }))
}

export function useSaveLimits(options: { onDone?: () => void } = {}) {
    return useMockMutation<QueueLimits>({
        label: 'Save limits',
        success: 'Concurrency limits saved',
        run: (limits) => {
            limitsStore.set(limits)
        },
        invalidate: [['jobs', 'limits']],
        onSuccess: () => options.onDone?.(),
    })
}

/** REAL: `deploymentListRetryPolicies` (packages/contracts/runtime). */
export function usePolicies() {
    return useMockQuery<RetryPolicy[]>(['jobs', 'policies'], () => [...policiesStore.get()])
}

export function useSavePolicy(options: { onDone?: () => void } = {}) {
    return useMockMutation<RetryPolicy>({
        label: 'Save policy',
        success: 'Retry policy saved',
        run: (policy) => {
            policiesStore.update((all) => all.map((item) => (item.id === policy.id ? policy : item)))
        },
        invalidate: [['jobs', 'policies']],
        onSuccess: () => options.onDone?.(),
    })
}

/** REAL: the queue's dead-letter list. */
export function useDeadLetters() {
    return useMockQuery<DeadLetter[]>(['jobs', 'dead-letters'], () => [...deadLettersStore.get()], {
        refetchInterval: 5_000,
    })
}

export function useReplayDeadLetter() {
    return useMockMutation<DeadLetter>({
        label: 'Replay job',
        success: (_data, letter) => `${letter.service} in ${letter.environment} is back in the queue`,
        run: (letter) => {
            deadLettersStore.update((all) => all.filter((item) => item.id !== letter.id))
        },
        invalidate: [['jobs', 'dead-letters']],
    })
}

export function useDiscardDeadLetter() {
    return useMockMutation<DeadLetter>({
        label: 'Discard job',
        success: 'Job discarded',
        run: (letter) => {
            deadLettersStore.update((all) => all.filter((item) => item.id !== letter.id))
        },
        invalidate: [['jobs', 'dead-letters']],
    })
}
