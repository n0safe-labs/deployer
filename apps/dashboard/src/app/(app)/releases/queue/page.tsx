'use client'

import { RefreshCw } from 'lucide-react'

import {
    Badge,
    Button,
    DataTable,
    EmptyState,
    KeyValueList,
    NotChecked,
    PageFrame,
    PageHeader,
    Panel,
    ReadError,
    Section,
    Skeleton,
    StatusMark,
    Time,
} from '@deployer/ui/dashboard'

import { ReleasesTabs } from '@/domains/releases/components/releases-tabs'
import { useReleaseQueue } from '@/domains/releases/hooks'
import { projectLimit, projectSlotText } from '@/domains/releases/models'
import { AppLink } from '@/lib/app-link'

/**
 * The release queue: what the runtime is waiting to build or roll out, and the retry policies it
 * will use.
 *
 * Every number is the runtime's own queue (`releases.queueSnapshot`). The runtime reports the
 * concurrency limits it enforces when it knows them; a limit it does not report is shown as
 * "Not reported" rather than a default, and there is no save control to fake one. A queue read
 * this caller may not perform (the platform-wide queue is operator-only) is named as denied,
 * never drawn as an empty queue.
 */

const STATUS_TONE: Record<string, 'live' | 'motion' | 'fault' | 'idle'> = {
    queued: 'idle',
    claimed: 'motion',
    running: 'motion',
    succeeded: 'live',
    failed: 'fault',
    cancelled: 'idle',
}

/** A source name as the person reads it, not the runtime's vocabulary. */
const SOURCE_LABEL: Record<string, string> = {
    queue: 'the queue',
    retryPolicies: 'retry policies',
    services: 'service names',
    projects: 'project names',
    deadLetters: 'dead letters',
}

const labelFor = (source: string): string => SOURCE_LABEL[source] ?? source

export default function ReleaseQueuePage() {
    const queue = useReleaseQueue()

    if (queue.isError && queue.data === undefined) {
        return (
            <PageFrame>
                <PageHeader
                    title="Deployment queue"
                    description="What the runtime is waiting to build or roll out, and the retry policies it will use."
                    actions={
                        <Button
                            variant="secondary"
                            loading={queue.isFetching}
                            onClick={() => void queue.refetch()}
                        >
                            <RefreshCw aria-hidden />
                            Refresh
                        </Button>
                    }
                />
                <ReleasesTabs pendingApprovals={undefined} />
                <ReadError
                    what="the deployment queue"
                    onRetry={() => void queue.refetch()}
                />
            </PageFrame>
        )
    }

    const snapshot = queue.data
    const notChecked = (snapshot?.notChecked ?? []).map(labelFor)
    const denied = snapshot?.denied ?? []
    const deniedQueue = denied.includes('queue')
    const deniedPolicies = denied.includes('retryPolicies')
    const queueUnavailable = deniedQueue
    const IN_FLIGHT = new Set(['queued', 'claimed', 'running'])
    const rows = (snapshot?.jobs ?? []).filter((job) =>
        IN_FLIGHT.has(job.status)
    )
    const counts = snapshot?.counts ?? {
        waiting: null,
        running: 0,
        blocked: null,
    }
    const slots = snapshot?.slots ?? {
        globalMax: null,
        perProject: null,
        running: 0,
        waiting: 0,
    }
    const policies = snapshot?.policies ?? []
    const projects = snapshot?.projects ?? []
    const perProjectLimit =
        snapshot === undefined ? null : projectLimit(snapshot)

    return (
        <PageFrame>
            <PageHeader
                title="Deployment queue"
                description="What the runtime is waiting to build or roll out, and the retry policies it will use."
                actions={
                    <>
                        <Button
                            size="sm"
                            variant="secondary"
                            loading={queue.isFetching}
                            onClick={() => void queue.refetch()}
                        >
                            <RefreshCw aria-hidden />
                            Refresh
                        </Button>
                        <Button size="sm" variant="secondary" asChild>
                            <AppLink href="/releases">All deployments</AppLink>
                        </Button>
                    </>
                }
            />
            <ReleasesTabs pendingApprovals={undefined} />

            <div className="mt-6 space-y-6">
                {notChecked.length > 0 ? (
                    <NotChecked
                        sources={notChecked}
                        onRetry={() => void queue.refetch()}
                    />
                ) : null}

                <Section
                    title="In flight"
                    description={
                        counts.waiting === null && counts.blocked === null
                            ? `Queued, claimed and running jobs. ${String(counts.running)} running.`
                            : `Queued, claimed and running jobs. ${counts.waiting === null ? '—' : String(counts.waiting)} waiting, ${String(counts.running)} running, ${counts.blocked === null ? '—' : String(counts.blocked)} blocked.`
                    }
                >
                    {queue.isPending && snapshot === undefined ? (
                        <Skeleton className="h-32 w-full" />
                    ) : queueUnavailable ? (
                        <QueueUnavailable />
                    ) : rows.length === 0 ? (
                        <EmptyState
                            title="Nothing in flight"
                            hint="A job appears here the moment the runtime queues a deployment."
                        />
                    ) : (
                        <DataTable
                            caption="Jobs in the deployment queue"
                            rows={rows}
                            getRowId={(row) => row.id}
                            columns={[
                                {
                                    id: 'job',
                                    header: 'Job',
                                    primary: true,
                                    cell: (row) => (
                                        <span className="flex flex-col">
                                            <span className="font-medium">
                                                {row.serviceName ??
                                                    `job ${row.id.slice(0, 8)}`}
                                            </span>
                                            <span className="text-muted-foreground text-xs">
                                                {row.type} ·{' '}
                                                {row.projectName ??
                                                    'Unknown project'}
                                                {row.environment === null
                                                    ? ''
                                                    : ` · ${row.environment}`}
                                            </span>
                                        </span>
                                    ),
                                },
                                {
                                    id: 'state',
                                    header: 'State',
                                    cell: (row) => (
                                        <span className="inline-flex flex-col gap-1">
                                            <StatusMark
                                                tone={
                                                    STATUS_TONE[row.status] ??
                                                    'idle'
                                                }
                                                word={row.status}
                                            />
                                            <span className="text-muted-foreground text-xs tabular-nums">
                                                attempt {row.attempts} of{' '}
                                                {row.maxAttempts}
                                            </span>
                                        </span>
                                    ),
                                },
                                {
                                    id: 'worker',
                                    header: 'Worker',
                                    cell: (row) =>
                                        row.workerId ?? (
                                            <span className="text-muted-foreground">
                                                —
                                            </span>
                                        ),
                                },
                                {
                                    id: 'waiting',
                                    header: 'Queued',
                                    cell: (row) => (
                                        <Time value={row.createdAt} />
                                    ),
                                },
                                {
                                    id: 'open',
                                    header: '',
                                    cell: (row) =>
                                        row.releaseId === null ? null : (
                                            <Button
                                                size="sm"
                                                variant="quiet"
                                                asChild
                                            >
                                                <AppLink
                                                    href={`/releases/${row.releaseId}`}
                                                >
                                                    Open
                                                </AppLink>
                                            </Button>
                                        ),
                                },
                            ]}
                        />
                    )}
                </Section>

                <Section
                    title="Limits"
                    description="The concurrency limits the runtime reports, and the retry policies it applies."
                >
                    <Panel title="Concurrency" padded>
                        <KeyValueList
                            empty="Not reported"
                            items={[
                                {
                                    label: 'Platform-wide',
                                    value: slots.globalMax,
                                },
                                {
                                    label: 'Per project',
                                    value: slots.perProject,
                                },
                                {
                                    label: 'Running now',
                                    value: queueUnavailable
                                        ? null
                                        : slots.running,
                                },
                                {
                                    label: 'Waiting now',
                                    value: queueUnavailable
                                        ? null
                                        : slots.waiting,
                                },
                            ]}
                        />
                        <p className="text-muted-foreground mt-3 text-xs">
                            {slots.globalMax === null &&
                            slots.perProject === null
                                ? 'The runtime does not report a concurrency limit today, so there is nothing to save here. A missing limit is shown as “Not reported”, never as 0.'
                                : 'The runtime reports the limits it enforces; a missing one is shown as “Not reported”, never as 0. There is nothing to edit here.'}
                        </p>
                    </Panel>

                    <Panel title="Retry policies" className="mt-3">
                        {deniedPolicies ? (
                            <EmptyState
                                title="You may not read the retry policies"
                                hint="This caller was refused the catalogue. Ask an administrator for access."
                            />
                        ) : policies.length === 0 ? (
                            <EmptyState
                                title="No retry policies"
                                hint="The runtime answered with an empty catalogue."
                            />
                        ) : (
                            <ul className="divide-border divide-y text-sm">
                                {policies.map((policy) => (
                                    <li
                                        key={policy.id}
                                        className="flex items-center justify-between gap-3 py-2"
                                    >
                                        <span className="min-w-0 truncate">
                                            {policy.label}
                                            {policy.jobType === null
                                                ? ''
                                                : ` · ${policy.jobType}`}
                                        </span>
                                        <span className="text-muted-foreground flex shrink-0 items-center gap-2 text-xs tabular-nums">
                                            {policy.maxAttempts}{' '}
                                            {policy.maxAttempts === 1
                                                ? 'attempt'
                                                : 'attempts'}{' '}
                                            ·{' '}
                                            {policy.strategy.replaceAll(
                                                '_',
                                                ' '
                                            )}
                                            {policy.enabled ? null : (
                                                <Badge>Off</Badge>
                                            )}
                                        </span>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </Panel>

                    {projects.length === 0 ? null : (
                        <Panel title="Per project" className="mt-3">
                            <ul className="divide-border divide-y text-sm">
                                {projects.map((project) => (
                                    <li
                                        key={project.projectId ?? 'unknown'}
                                        className="flex items-center justify-between gap-3 py-2"
                                    >
                                        <span className="truncate">
                                            {project.name ??
                                                project.projectId ??
                                                'Unknown project'}
                                        </span>
                                        <span className="text-muted-foreground shrink-0 tabular-nums">
                                            {projectSlotText(
                                                project.running,
                                                project.waiting,
                                                perProjectLimit
                                            )}
                                            {project.blocked === 0
                                                ? ''
                                                : ` · ${String(project.blocked)} blocked`}
                                        </span>
                                    </li>
                                ))}
                            </ul>
                        </Panel>
                    )}
                </Section>
            </div>
        </PageFrame>
    )
}

function QueueUnavailable() {
    return (
        <EmptyState
            title="The queue is available to platform operators"
            hint="This caller may not read the platform-wide queue. Ask an administrator for a platform operator role."
        />
    )
}
