'use client'

import { useState } from 'react'

import type {
    ServiceScheduleListRow,
    ServiceScheduleRun,
} from '@deployer/bff-contracts'
import {
    Badge,
    Button,
    EmptyState,
    Panel,
    ReadError,
    StatusMark,
    Time,
} from '@deployer/ui/dashboard'

import { ScheduleExecutorPanel } from '@/domains/schedules/components/schedule-executor-panel'
import {
    useServiceScheduleRun,
    useServiceScheduleRunLogs,
    useServiceScheduleRuns,
} from '@/domains/schedules/hooks'

function runTone(
    status: ServiceScheduleRun['status']
): 'live' | 'fault' | 'motion' | 'idle' {
    switch (status) {
        case 'success':
            return 'live'
        case 'failed':
            return 'fault'
        case 'running':
        case 'queued':
            return 'motion'
        default:
            return 'idle'
    }
}

/** Bounded log page size: the ledger is an excerpt, never a full archive. */
const LOG_PAGE_SIZE = 200

/**
 * One schedule's run history with the per-attempt ledger and the bounded log
 * of the selected run. Reads go through the domain hooks; this component only
 * holds the selection and the log cursor.
 */
export function ScheduleRunsPanel({
    serviceId,
    schedule,
}: {
    serviceId: string
    schedule: ServiceScheduleListRow
}) {
    const runs = useServiceScheduleRuns(serviceId, schedule.id)
    const [selectedRunId, setSelectedRunId] = useState<string | null>(null)
    const runId = selectedRunId ?? runs.data?.data[0]?.id
    const detail = useServiceScheduleRun(serviceId, schedule.id, runId)

    // Log cursor stack: each entry is the `afterSequence` of one page.
    const [logCursors, setLogCursors] = useState<number[]>([0])
    const cursor = logCursors[logCursors.length - 1] ?? 0
    const logs = useServiceScheduleRunLogs(serviceId, schedule.id, runId, {
        afterSequence: cursor,
        limit: LOG_PAGE_SIZE,
    })

    const selectRun = (id: string) => {
        setSelectedRunId(id)
        setLogCursors([0])
    }

    return (
        <div className="space-y-4">
            <Panel
                title={`Runs of ${schedule.name}`}
                meta={runs.data?.data.length}
                description="Attempts and bounded output for each run. A manual run names who asked for it."
                padded
            >
                {schedule.paused ? (
                    <p className="text-muted-foreground mb-3 text-sm">
                        This schedule is paused. It will not fire until it is
                        resumed
                        {schedule.pausedBy === null
                            ? '.'
                            : ` (paused by ${schedule.pausedBy}).`}
                    </p>
                ) : null}

                {runs.isError ? (
                    <ReadError
                        what="this schedule’s runs"
                        onRetry={() => void runs.refetch()}
                    />
                ) : runs.isLoading ? (
                    <p className="text-muted-foreground text-sm">Loading…</p>
                ) : (runs.data?.data.length ?? 0) === 0 ? (
                    <EmptyState
                        title="No runs yet"
                        hint="Run it now, or wait for the next occurrence."
                    />
                ) : (
                    <div className="space-y-4">
                        <ul className="space-y-1">
                            {(runs.data?.data ?? []).map((run) => (
                                <li key={run.id}>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            selectRun(run.id)
                                        }}
                                        aria-pressed={run.id === runId}
                                        className={`border-border flex w-full items-center justify-between gap-3 rounded-md border px-3 py-2 text-left ${
                                            run.id === runId
                                                ? 'bg-muted'
                                                : 'hover:bg-muted/50'
                                        }`}
                                    >
                                        <span className="flex min-w-0 items-center gap-2">
                                            <StatusMark
                                                tone={runTone(run.status)}
                                                word={run.status}
                                            />
                                            <Badge>{run.trigger}</Badge>
                                            {run.hasLogs ? (
                                                <Badge>logs</Badge>
                                            ) : null}
                                        </span>
                                        <span className="text-muted-foreground flex shrink-0 flex-wrap items-center gap-2 text-xs">
                                            {run.actor === null ? null : (
                                                <span>by {run.actor}</span>
                                            )}
                                            <span>
                                                {run.scheduledFor === null
                                                    ? 'manual'
                                                    : 'due '}
                                                {run.scheduledFor ===
                                                null ? null : (
                                                    <Time
                                                        value={run.scheduledFor}
                                                    />
                                                )}
                                            </span>
                                            <Time
                                                value={
                                                    run.startedAt ??
                                                    run.createdAt
                                                }
                                            />
                                            <span>
                                                exit {run.exitCode ?? '—'}
                                            </span>
                                        </span>
                                    </button>
                                </li>
                            ))}
                        </ul>

                        {runId === undefined ? null : detail.isError ? (
                            <ReadError
                                what="this run’s attempts"
                                onRetry={() => void detail.refetch()}
                            />
                        ) : detail.isLoading ? (
                            <p className="text-muted-foreground text-sm">
                                Loading attempts…
                            </p>
                        ) : (
                            <div className="space-y-4">
                                <div>
                                    <p className="mb-2 text-sm font-medium">
                                        Attempts
                                    </p>
                                    {(detail.data?.attempts.length ?? 0) ===
                                    0 ? (
                                        <p className="text-muted-foreground text-sm">
                                            No container attempt was recorded
                                            for this run.
                                        </p>
                                    ) : (
                                        <ul className="space-y-1 text-sm">
                                            {detail.data?.attempts.map(
                                                (attempt) => (
                                                    <li
                                                        key={attempt.id}
                                                        className="border-border flex flex-wrap items-center gap-2 rounded-md border px-3 py-2"
                                                    >
                                                        <span className="font-medium">
                                                            {attempt.stepName}
                                                        </span>
                                                        <span className="text-muted-foreground">
                                                            attempt{' '}
                                                            {attempt.attempt}
                                                        </span>
                                                        <StatusMark
                                                            tone={
                                                                attempt.status ===
                                                                'success'
                                                                    ? 'live'
                                                                    : attempt.status ===
                                                                        'running'
                                                                      ? 'motion'
                                                                      : attempt.status ===
                                                                          'skipped'
                                                                        ? 'idle'
                                                                        : 'fault'
                                                            }
                                                            word={
                                                                attempt.status
                                                            }
                                                        />
                                                        <span className="text-muted-foreground text-xs">
                                                            exit{' '}
                                                            {attempt.exitCode ??
                                                                '—'}
                                                            {attempt.startedAt ===
                                                            null
                                                                ? null
                                                                : ' · '}
                                                            {attempt.startedAt ===
                                                            null ? null : (
                                                                <Time
                                                                    value={
                                                                        attempt.startedAt
                                                                    }
                                                                />
                                                            )}
                                                        </span>
                                                        {attempt.error ===
                                                        null ? null : (
                                                            <span className="text-destructive block w-full text-xs">
                                                                {attempt.error}
                                                            </span>
                                                        )}
                                                    </li>
                                                )
                                            )}
                                        </ul>
                                    )}
                                </div>

                                <div>
                                    <div className="mb-2 flex items-center justify-between gap-2">
                                        <p className="text-sm font-medium">
                                            Output
                                        </p>
                                        <span className="flex items-center gap-2">
                                            <Button
                                                size="sm"
                                                variant="quiet"
                                                disabled={
                                                    logCursors.length <= 1
                                                }
                                                onClick={() => {
                                                    setLogCursors((prev) =>
                                                        prev.slice(0, -1)
                                                    )
                                                }}
                                            >
                                                Previous
                                            </Button>
                                            <Button
                                                size="sm"
                                                variant="quiet"
                                                disabled={
                                                    logs.data?.truncated !==
                                                    true
                                                }
                                                onClick={() => {
                                                    const next =
                                                        logs.data?.nextSequence
                                                    if (
                                                        next !== null &&
                                                        next !== undefined
                                                    ) {
                                                        setLogCursors(
                                                            (prev) => [
                                                                ...prev,
                                                                next,
                                                            ]
                                                        )
                                                    }
                                                }}
                                            >
                                                Next
                                            </Button>
                                        </span>
                                    </div>
                                    {logs.isError ? (
                                        <ReadError
                                            what="this run’s output"
                                            onRetry={() => void logs.refetch()}
                                        />
                                    ) : logs.isLoading ? (
                                        <p className="text-muted-foreground text-sm">
                                            Loading output…
                                        </p>
                                    ) : (logs.data?.data.length ?? 0) === 0 ? (
                                        <p className="text-muted-foreground text-sm">
                                            No output was captured for this run.
                                        </p>
                                    ) : (
                                        <pre className="bg-muted/40 max-h-96 overflow-auto rounded-md border p-3 font-mono text-xs whitespace-pre-wrap">
                                            {logs.data?.data
                                                .map((line) =>
                                                    line.stream === 'stderr'
                                                        ? `[stderr] ${line.chunk}`
                                                        : line.stream ===
                                                            'system'
                                                          ? `[system] ${line.chunk}`
                                                          : line.chunk
                                                )
                                                .join('\n')}
                                        </pre>
                                    )}
                                    {logs.data?.truncated === true ? (
                                        <p className="text-muted-foreground mt-1 text-xs">
                                            More output exists; page through it
                                            above (bounded excerpt).
                                        </p>
                                    ) : null}
                                </div>
                            </div>
                        )}
                    </div>
                )}
            </Panel>
            <ScheduleExecutorPanel serviceId={serviceId} schedule={schedule} />
        </div>
    )
}
