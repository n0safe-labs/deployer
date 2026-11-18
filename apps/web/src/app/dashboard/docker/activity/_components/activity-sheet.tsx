'use client'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import {
    Sheet,
    SheetContent,
    SheetDescription,
    SheetHeader,
    SheetTitle,
} from '@n0safe-labs/ui/components/shadcn/sheet'

import type { DockerRuntimeActivityEntity } from '@deployer/contracts-entities'

import { Status } from '@/components/dashboard/status/Status'
import { formatPercent } from '@/lib/format'
import { formatAbsolute } from '@/lib/format/time'

import { DockerCopyableId } from '../../_components/docker-copy-button'
import {
    resolveResourceName,
    resolveSwarmSummary,
} from '../_utils/activity-fields'
import { describeActivity } from '../_utils/describe-activity'

import { SEVERITY_LABELS, severityVariant } from './activity-severity'

import type { ReactNode } from 'react'

function Field({ label, children }: { label: string; children: ReactNode }) {
    return (
        <div className="min-w-0">
            <dt className="text-muted-foreground text-xs">{label}</dt>
            <dd className="text-sm break-words">{children}</dd>
        </div>
    )
}

/**
 * `?event=<id>` opens this sheet. It is a side sheet, not a panel above the
 * table, so selecting a row never scroll-shifts the clicked row off screen
 * (defect 10); the id in the URL is the whole state (defect 11).
 */
export function ActivitySheet({
    eventId,
    activity,
    isFetching,
    isError,
    onClose,
}: {
    eventId: string | null
    activity: DockerRuntimeActivityEntity | null
    isFetching: boolean
    isError: boolean
    onClose: () => void
}) {
    return (
        <Sheet
            open={eventId !== null}
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
        >
            <SheetContent side="right" className="w-full gap-0 sm:max-w-[32rem]">
                <SheetHeader className="border-b pr-12">
                    <SheetTitle>
                        {activity
                            ? describeActivity({
                                  source: activity.source,
                                  action: activity.action,
                                  resourceName: resolveResourceName(activity),
                              })
                            : 'Engine event'}
                    </SheetTitle>
                    <SheetDescription>
                        {activity
                            ? `${activity.source}.${activity.action}`
                            : 'One event recorded by the Docker engine on this node.'}
                    </SheetDescription>
                </SheetHeader>
                <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 py-4">
                    {activity ? (
                        <ActivityFacts
                            activity={activity}
                            isFetching={isFetching}
                            isError={isError}
                        />
                    ) : (
                        <p className="text-muted-foreground text-sm">
                            {isError
                                ? `Could not load event ${eventId ?? ''} from this node's history.`
                                : isFetching
                                  ? 'Loading this event…'
                                  : `Event ${eventId ?? ''} is not in this node's history.`}
                        </p>
                    )}
                </div>
            </SheetContent>
        </Sheet>
    )
}

function ActivityFacts({
    activity,
    isFetching,
    isError,
}: {
    activity: DockerRuntimeActivityEntity
    isFetching: boolean
    isError: boolean
}) {
    const swarmSummary = resolveSwarmSummary(activity)
    return (
        <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-1.5">
                <Status model="runtimeActivity" value={activity.status} />
                <Badge variant={severityVariant(activity.severity)}>
                    {SEVERITY_LABELS[activity.severity]}
                </Badge>
                {isFetching ? (
                    <span className="text-muted-foreground text-xs">
                        Refreshing…
                    </span>
                ) : null}
                {isError ? (
                    <span className="text-destructive text-xs">
                        Could not refresh; showing the copy from the list.
                    </span>
                ) : null}
            </div>

            <dl className="grid gap-3 sm:grid-cols-2">
                <Field label="Occurred">
                    {formatAbsolute(activity.occurredAt)}
                </Field>
                <Field label="Resource">
                    {resolveResourceName(activity)}
                </Field>
                <Field label="Flow">
                    <DockerCopyableId
                        value={activity.flowId}
                        short={activity.flowId.slice(0, 12)}
                        label="flow id"
                    />
                </Field>
                <Field label="Progress">
                    <span className="tabular-nums">
                        {formatPercent(activity.progress, {
                            scale: 'percent',
                        })}
                    </span>
                </Field>
                <Field label="Stage">{activity.stage ?? '—'}</Field>
                <Field label="Scanner">{activity.scanner ?? '—'}</Field>
                {activity.swarmService ? (
                    <>
                        <Field label="Service">
                            {activity.swarmService.serviceName}
                        </Field>
                        <Field label="Mode">{activity.swarmService.mode}</Field>
                        <Field label="Tasks">{swarmSummary ?? '—'}</Field>
                        <Field label="Image">
                            <code className="font-mono text-xs">
                                {activity.swarmService.image}
                            </code>
                        </Field>
                    </>
                ) : null}
            </dl>

            {activity.swarmTasks.length > 0 ? (
                <div className="space-y-1">
                    <h3 className="text-xs font-medium">Swarm tasks</h3>
                    {activity.swarmTasks.map((task) => (
                        <div
                            key={task.taskId}
                            className="border-border/60 flex flex-wrap items-center gap-2 rounded border px-2 py-1.5 text-sm"
                        >
                            <Badge variant="outline">
                                slot {task.slot ?? '—'}
                            </Badge>
                            <span className="text-muted-foreground">
                                {task.state}
                            </span>
                            {task.error ? (
                                <span className="text-destructive font-medium">
                                    {task.error}
                                </span>
                            ) : null}
                        </div>
                    ))}
                </div>
            ) : null}
            {activity.swarmService?.updateMessage ? (
                <p className="border-destructive/40 bg-destructive/5 text-destructive rounded border px-2 py-1.5 text-sm">
                    {activity.swarmService.updateMessage}
                </p>
            ) : null}
            {activity.message ? (
                <p className="border-border/60 rounded border px-2 py-1.5 text-sm">
                    {activity.message}
                </p>
            ) : null}

            <details className="border-border/60 rounded border p-2">
                <summary className="cursor-pointer text-sm font-medium">
                    Raw payload and attributes
                </summary>
                <pre className="bg-muted/40 mt-2 max-h-80 overflow-auto rounded p-2 font-mono text-xs">
                    {JSON.stringify(
                        {
                            actorAttributes: activity.actorAttributes,
                            payload: activity.payload,
                            raw: activity.raw,
                        },
                        null,
                        2
                    )}
                </pre>
            </details>
        </div>
    )
}
