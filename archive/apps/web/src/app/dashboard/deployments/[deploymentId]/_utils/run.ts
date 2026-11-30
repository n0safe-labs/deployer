/**
 * Reads of ONE deployment run for its own route.
 *
 * Everything here is derived from the run DTO, from the log pages the route
 * fetched, or from `deployment.stream` events. Nothing is guessed from a
 * neighbouring row: a phase the run never recorded gets no step, and a missing
 * value stays `null` (the view prints `—`).
 */
import type {
    Deployment,
    DeploymentLog,
    DeploymentStatus,
} from '@deployer/contracts-entities'
import { deploymentStatusSchema } from '@deployer/contracts-entities'

import { lookupStatus } from '@/components/dashboard/status/vocabulary'
import type { TimelineEntry } from '@/components/dashboard/timeline'
import { formatPercent } from '@/lib/format'
import { formatDuration } from '@/lib/format/time'

import { isInProgress, toTime } from '../../../projects/_utils/workload'

/** `01J9…` — the short form every surface prints. */
export function shortRunId(id: string): string {
    return id.slice(0, 8)
}

/** The subset of `deployment.stream` this route reads, described structurally. */
export interface StreamEventLike {
    type: string
    status?: unknown
    log?: DeploymentLog
}

/**
 * The newest streamed `statusChanged`, or the status the page was loaded with.
 * A value the contract does not know is ignored: the badge never renders a
 * status the API could not have written.
 */
export function liveStatus(
    events: readonly StreamEventLike[],
    fallback: DeploymentStatus
): DeploymentStatus {
    let status = fallback
    for (const event of events) {
        if (event.type !== 'statusChanged') continue
        const parsed = deploymentStatusSchema.safeParse(event.status)
        if (parsed.success) status = parsed.data
    }
    return status
}

/** The lines carried by `logAppended` events, in arrival order. */
export function streamedLogs(
    events: readonly StreamEventLike[]
): DeploymentLog[] {
    const logs: DeploymentLog[] = []
    for (const event of events) {
        if (event.type === 'logAppended' && event.log !== undefined) {
            logs.push(event.log)
        }
    }
    return logs
}

/**
 * Merge the paged REST history with the streamed tail: deduplicate by id and
 * order by timestamp, so a replayed event never renders out of time order.
 */
export function mergeLogs(
    pages: readonly (readonly DeploymentLog[])[],
    streamed: readonly DeploymentLog[]
): DeploymentLog[] {
    const byId = new Map<string, DeploymentLog>()
    for (const page of pages) {
        for (const log of page) byId.set(log.id, log)
    }
    for (const log of streamed) byId.set(log.id, log)
    return [...byId.values()].sort(
        (left, right) => Date.parse(left.timestamp) - Date.parse(right.timestamp)
    )
}

/** Distinct non-empty `phase` values in first-seen order — the filter's options. */
export function logPhases(logs: readonly DeploymentLog[]): string[] {
    const phases: string[] = []
    for (const log of logs) {
        const phase = log.phase?.trim()
        if (phase && !phases.includes(phase)) phases.push(phase)
    }
    return phases
}

function elapsed(start: string | null, end: string | null): string | null {
    const from = toTime(start)
    const to = toTime(end)
    if (from === null || to === null || to < from) return null
    return formatDuration(to - from)
}

export interface RunTimelineInput {
    status: DeploymentStatus
    createdAt: string
    buildStartedAt: string | null
    buildCompletedAt: string | null
    deployStartedAt: string | null
    deployCompletedAt: string | null
    errorMessage: string | null
    progress: Deployment['progress']
}

type PhaseState = 'pending' | 'ok' | 'failed'

/**
 * A recorded phase that never completed is `failed` only when the run ended.
 * A run still in progress has a `pending` phase; a dead run never shows one, so
 * no dot animates after the outcome is known.
 */
function phaseState(end: string | null, status: DeploymentStatus): PhaseState {
    if (end !== null) return 'ok'
    if (isInProgress(status)) return 'pending'
    return 'failed'
}

/**
 * The lifecycle the run actually recorded: queued, then a build and/or deploy
 * phase for each start timestamp, then the outcome. Durations are recorded
 * timestamps, never wall-clock guesses.
 */
export function runTimeline(run: RunTimelineInput): TimelineEntry[] {
    const entries: TimelineEntry[] = [
        {
            at: run.createdAt,
            label: 'Queued',
            state: isInProgress(run.status) && run.buildStartedAt === null
                ? 'pending'
                : 'ok',
        },
    ]

    for (const phase of [
        {
            label: 'Build',
            at: run.buildStartedAt,
            end: run.buildCompletedAt,
        },
        {
            label: 'Deploy',
            at: run.deployStartedAt,
            end: run.deployCompletedAt,
        },
    ]) {
        if (phase.at === null) continue
        const took = elapsed(phase.at, phase.end)
        entries.push({
            at: phase.at,
            label: phase.label,
            state: phaseState(phase.end, run.status),
            ...(took === null ? {} : { detail: `took ${took}` }),
        })
    }

    const settled = !isInProgress(run.status)
    const percent = run.progress?.overallPercent
    entries.push({
        at: run.deployCompletedAt ?? run.buildCompletedAt,
        label: 'Outcome',
        state: settled
            ? run.status === 'failed'
                ? 'failed'
                : 'ok'
            : 'pending',
        // The one place the primitive's three-state vocabulary is too coarse:
        // a cancelled run is neither failed nor done, so it keeps a neutral dot.
        ...(run.status === 'cancelled' ? { tone: 'neutral' as const } : {}),
        detail:
            settled
                ? run.status === 'cancelled'
                    ? 'Cancelled — the run was stopped before it finished.'
                    : (run.errorMessage ??
                      lookupStatus('deployment', run.status).word)
                : typeof percent === 'number'
                  ? `${formatPercent(percent, { scale: 'percent' })} reported complete`
                  : 'Still running.',
    })

    return entries
}
