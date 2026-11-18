'use client'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'

import type { DockerRuntimeActivityEntity } from '@deployer/contracts-entities'

import { Time } from '@/components/dashboard/relative-time'
import { Status } from '@/components/dashboard/status/Status'
import type { DataTableColumn } from '@/components/data-table/DataTableShell'

import {
    resolveResourceName,
    resolveSwarmSummary,
    resolveSwarmTaskErrors,
} from '../_utils/activity-fields'
import { describeActivity } from '../_utils/describe-activity'

import { SEVERITY_LABELS, severityVariant } from './activity-severity'

/**
 * `Event · Severity · Status · Detail · When`. The sentence is the row's one
 * target: it opens the detail sheet keyed by `?event=`, so the table never
 * pushes itself down (defect 10) and the link survives a reload (defect 11).
 */
export function activityColumns({
    onOpen,
}: {
    onOpen: (id: string) => void
}): readonly DataTableColumn<DockerRuntimeActivityEntity>[] {
    return [
        {
            id: 'event',
            header: 'Event',
            priority: 1,
            cell: (activity) => {
                const resourceName = resolveResourceName(activity)
                const swarmSummary = resolveSwarmSummary(activity)
                return (
                    <div className="min-w-56">
                        <button
                            type="button"
                            onClick={() => {
                                onOpen(activity.id)
                            }}
                            className="focus-visible:outline-ring block max-w-96 text-left text-sm font-medium hover:underline focus-visible:outline-2"
                        >
                            {describeActivity({
                                source: activity.source,
                                action: activity.action,
                                resourceName,
                            })}
                        </button>
                        <p className="text-muted-foreground font-mono text-xs">
                            {activity.source}.{activity.action}
                        </p>
                        {swarmSummary ? (
                            <p className="text-muted-foreground text-xs tabular-nums">
                                {swarmSummary}
                            </p>
                        ) : null}
                    </div>
                )
            },
        },
        {
            id: 'severity',
            header: 'Severity',
            priority: 2,
            nowrap: true,
            cell: (activity) => (
                <Badge variant={severityVariant(activity.severity)}>
                    {SEVERITY_LABELS[activity.severity]}
                </Badge>
            ),
        },
        {
            id: 'status',
            header: 'Status',
            priority: 3,
            nowrap: true,
            cell: (activity) => (
                <Status
                    model="runtimeActivity"
                    value={activity.status}
                    size="sm"
                />
            ),
        },
        {
            id: 'detail',
            header: 'Detail',
            priority: 4,
            cell: (activity) => {
                const errors = resolveSwarmTaskErrors(activity)
                if (errors.length > 0) {
                    return (
                        <p
                            className="text-destructive max-w-96 truncate text-sm font-medium"
                            title={errors.join(' · ')}
                        >
                            {errors[0]}
                        </p>
                    )
                }
                const detail =
                    activity.message ?? activity.stage ?? activity.scanner
                return (
                    <p
                        className="text-muted-foreground max-w-96 truncate text-sm"
                        title={detail ?? undefined}
                    >
                        {detail ?? '—'}
                    </p>
                )
            },
        },
        {
            id: 'when',
            header: 'When',
            priority: 5,
            nowrap: true,
            sortKey: 'occurredAt',
            cell: (activity) => <Time iso={activity.occurredAt} />,
        },
    ]
}
