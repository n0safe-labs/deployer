'use client'

import { StatusBadge } from '@/components/dashboard/status'
import { formatDateTime } from '@/lib/format/date'

import { formatDuration, toTime } from '../../projects/_utils/workload'
import type { TimelineStep } from '../_utils/deployment-run'

const DOT: Record<TimelineStep['state'], string> = {
    done: 'bg-status-live',
    active: 'bg-status-busy animate-pulse motion-reduce:animate-none',
    failed: 'bg-status-danger',
    cancelled: 'bg-status-idle',
    pending: 'bg-status-idle',
}

const STATE_TEXT: Record<TimelineStep['state'], string> = {
    done: 'Done',
    active: 'In progress',
    failed: 'Failed',
    cancelled: 'Cancelled',
    pending: 'Not reached',
}

function elapsed(step: TimelineStep): string | null {
    if (step.end === null) return null
    const start = toTime(step.at)
    const end = toTime(step.end)
    if (start === null || end === null || end < start) return null
    return formatDuration(end - start)
}

/**
 * The run's recorded lifecycle. Every row is a real DTO timestamp or the
 * terminal status; a phase the run never started has no row.
 */
export function DeploymentTimeline({
    steps,
    status,
}: {
    steps: readonly TimelineStep[]
    /** Rendered instead of the terminal label. */
    status: string
}) {
    return (
        <ol className="space-y-3">
            {steps.map((step) => (
                <li key={step.key} className="flex gap-3">
                    <span
                        className={`mt-1.5 size-2 shrink-0 rounded-full ${DOT[step.state]}`}
                        aria-hidden
                    />
                    <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                            {step.key === 'terminal' ? (
                                <StatusBadge status={status} />
                            ) : (
                                <span className="text-sm font-medium">
                                    {step.label}
                                </span>
                            )}
                            <span className="text-muted-foreground text-xs">
                                {STATE_TEXT[step.state]}
                            </span>
                            {step.at === null ? (
                                <span className="text-muted-foreground text-xs">
                                    no timestamp recorded
                                </span>
                            ) : (
                                <time
                                    dateTime={step.at}
                                    className="text-muted-foreground text-xs tabular-nums"
                                >
                                    {formatDateTime(step.at)}
                                </time>
                            )}
                            {elapsed(step) === null ? null : (
                                <span className="text-muted-foreground text-xs tabular-nums">
                                    took {elapsed(step)}
                                </span>
                            )}
                        </div>
                        {step.detail === null ? null : (
                            <p className="text-muted-foreground mt-0.5 text-sm break-words">
                                {step.detail}
                            </p>
                        )}
                    </div>
                </li>
            ))}
        </ol>
    )
}
