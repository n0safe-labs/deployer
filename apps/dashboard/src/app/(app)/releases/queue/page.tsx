'use client'

import { RefreshCw } from 'lucide-react'
import { useState } from 'react'

import type {
    ReleaseQueueDeadLetter,
    ReleaseQueuePolicy,
} from '@deployer/bff-contracts'
import {
    Badge,
    Button,
    ConfirmDialog,
    DataTable,
    EmptyState,
    Field,
    InlineAlert,
    KeyValueList,
    NotChecked,
    PageFrame,
    PageHeader,
    Pagination,
    Panel,
    ReadError,
    Section,
    Select,
    Skeleton,
    StatusMark,
    Switch,
    TextInput,
    Textarea,
    Time,
    errorMessage,
    type ActionMenuItem,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

import { ReleasesTabs } from '@/domains/releases/components/releases-tabs'
import {
    useReplayDeadLetter,
    useReleaseQueueDeadLetters,
} from '@/domains/releases/hooks/dead-letter-hooks'
import {
    useReleaseQueue,
    useUpdateQueueRetryPolicy,
} from '@/domains/releases/hooks'
import {
    DEAD_LETTER_REASON_OPTIONS,
    DEAD_LETTER_REASON_VALUES,
    DEAD_LETTER_TYPE_OPTIONS,
    DEAD_LETTER_TYPE_VALUES,
    deadLetterReasonWords,
    projectLimit,
    projectSlotText,
    queueCountsWords,
} from '@/domains/releases/models'
import { AppLink } from '@/lib/nav/app-link'
import { param } from '@/lib/url-state/search-params/search-params'
import { useUrlState } from '@/lib/url-state/use-search-param'
import { Releases, ReleasesReleaseId, ServicesServiceId } from '@/routes'

/**
 * The release queue: what the runtime is waiting to build or roll out, the dead letters it gave
 * up on, and the retry policies it will use.
 *
 * Every number is the runtime's own queue (`releases.queueSnapshot`) or its dead-letter list
 * (`releases.queueDeadLetters`). A source this caller may not read, or that did not answer, is
 * named as such: an unread queue is never drawn as "nothing in flight" and its counts are never
 * painted as 0.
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
}

const DEAD_LETTER_SOURCE_LABEL: Record<string, string> = {
    deadLetters: 'the dead letters',
    services: 'service names',
    projects: 'project names',
}

const labelFor = (source: string): string => SOURCE_LABEL[source] ?? source

const DEAD_LETTERS = {
    reason: param.oneOf(DEAD_LETTER_REASON_VALUES, 'any'),
    type: param.oneOf(DEAD_LETTER_TYPE_VALUES, 'any'),
    offset: param.int(0, { min: 0 }),
    limit: param.int(100, { min: 1, max: 100 }),
}

export default function ReleaseQueuePage() {
    const { state, set } = useUrlState(DEAD_LETTERS, {
        resetKeys: ['offset'],
    })
    const queue = useReleaseQueue()
    const deadLetters = useReleaseQueueDeadLetters({
        ...(state.reason === 'any' ? {} : { reason: state.reason }),
        ...(state.type === 'any' ? {} : { type: state.type }),
        offset: state.offset,
        limit: state.limit,
    })
    const [replayTarget, setReplayTarget] =
        useState<ReleaseQueueDeadLetter | null>(null)
    const [replayReason, setReplayReason] = useState('')
    const replay = useReplayDeadLetter()
    const [editingPolicy, setEditingPolicy] =
        useState<ReleaseQueuePolicy | null>(null)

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
    const queueUnread = snapshot?.notChecked.includes('queue') ?? false
    const queueUnavailable = deniedQueue
    const IN_FLIGHT = new Set(['queued', 'claimed', 'running'])
    const rows = (snapshot?.jobs ?? []).filter((job) =>
        IN_FLIGHT.has(job.status)
    )
    const counts = snapshot?.counts ?? {
        waiting: null,
        running: null,
        blocked: null,
    }
    const slots = snapshot?.slots ?? {
        globalMax: null,
        perProject: null,
        running: null,
        waiting: null,
    }
    const policies = snapshot?.policies ?? []
    const projects = snapshot?.projects ?? []
    const perProjectLimit =
        snapshot === undefined ? null : projectLimit(snapshot)
    // No counts before the first answer: a default would paint 0s above the skeleton. Once the
    // queue answered, a null count is a dash (the read it needed did not happen).
    const countsDescription =
        snapshot === undefined
            ? 'Queued, claimed and running jobs.'
            : `Queued, claimed and running jobs. ${queueCountsWords(counts)}`

    const deadLetterData = deadLetters.data
    const deadLetterDenied =
        deadLetterData?.denied.includes('deadLetters') ?? false
    const deadLetterUnread =
        deadLetterData?.notChecked.includes('deadLetters') ?? false
    const deadLetterSources = (deadLetterData?.notChecked ?? []).map(
        (source) => DEAD_LETTER_SOURCE_LABEL[source] ?? source
    )
    const deadLetterFiltered = state.reason !== 'any' || state.type !== 'any'
    // `services`/`projects` may fail while the list itself answered: keep the rows and name the
    // gap above them. A failed list replaces the table with the same `NotChecked`, never the
    // table's default "Nothing to show" (an unread queue is not an empty one).
    const deadLetterNamesUnread =
        deadLetterSources.length > 0 && !deadLetterUnread
    const deadLetterDescription = deadLetterDenied
        ? 'Jobs whose retries were exhausted or moved by hand. This caller may not read the dead-letter list.'
        : deadLetterUnread
          ? 'Jobs whose retries were exhausted or moved by hand. The dead-letter list was not checked, so its total is unknown.'
          : deadLetterData === undefined
            ? 'Jobs whose retries were exhausted or moved by hand.'
            : `Jobs whose retries were exhausted or moved by hand. ${String(deadLetterData.total)} ${deadLetterData.total === 1 ? 'dead letter' : 'dead letters'}${deadLetterFiltered ? ' match these filters' : ''}.`

    const deadLetterColumns: DataTableColumn<ReleaseQueueDeadLetter>[] = [
        {
            id: 'service',
            header: 'Service',
            primary: true,
            cell: (row) => (
                <span className="flex flex-col">
                    <span className="font-medium">
                        {row.serviceId === null ? (
                            (row.serviceName ?? `job ${row.id.slice(0, 8)}`)
                        ) : (
                            <AppLink
                                href={ServicesServiceId({
                                    serviceId: row.serviceId,
                                })}
                                className="hover:underline"
                            >
                                {row.serviceName ?? row.serviceId}
                            </AppLink>
                        )}
                    </span>
                    <span className="text-muted-foreground text-xs">
                        {row.type} ·{' '}
                        {row.projectName ?? row.projectId ?? 'Unknown project'}
                        {row.environment === null
                            ? ''
                            : ` · ${row.environment}`}
                    </span>
                </span>
            ),
        },
        {
            id: 'reason',
            header: 'Reason',
            cell: (row) => deadLetterReasonWords(row.reason),
        },
        {
            id: 'attempts',
            header: 'Attempts',
            align: 'end',
            cell: (row) =>
                `${String(row.attempts)} of ${String(row.maxAttempts)}`,
        },
        {
            id: 'error',
            header: 'Last error',
            hideBelow: 'md',
            cell: (row) =>
                row.lastError === null ? (
                    <span className="text-muted-foreground">—</span>
                ) : (
                    <span
                        className="block max-w-[36ch] truncate"
                        title={row.lastError}
                    >
                        {row.lastError}
                    </span>
                ),
        },
        {
            id: 'moved',
            header: 'Moved',
            hideBelow: 'sm',
            cell: (row) => <Time value={row.movedAt} />,
        },
        {
            id: 'replays',
            header: 'Replays',
            align: 'end',
            cell: (row) => (
                <span className="inline-flex flex-col gap-0.5 tabular-nums">
                    <span>{String(row.replayCount)}</span>
                    {row.lastReplayAt === null ? null : (
                        <span className="text-muted-foreground text-xs">
                            last <Time value={row.lastReplayAt} />
                        </span>
                    )}
                </span>
            ),
        },
    ]

    const deadLetterRowActions = (
        row: ReleaseQueueDeadLetter
    ): readonly ActionMenuItem[] => [
        ...(row.releaseId === null
            ? []
            : [
                  {
                      label: 'Open deployment',
                      href: ReleasesReleaseId({ releaseId: row.releaseId }),
                  },
              ]),
        {
            label: 'Replay',
            separatorBefore: row.releaseId !== null,
            onSelect: () => {
                setReplayTarget(row)
                setReplayReason('')
            },
        },
    ]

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
                            <AppLink href={Releases()}>All deployments</AppLink>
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

                <Section title="In flight" description={countsDescription}>
                    {queue.isPending && snapshot === undefined ? (
                        <Skeleton className="h-32 w-full" />
                    ) : queueUnavailable ? (
                        <QueueUnavailable />
                    ) : rows.length > 0 ? (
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
                                                    href={ReleasesReleaseId({
                                                        releaseId:
                                                            row.releaseId,
                                                    })}
                                                >
                                                    Open
                                                </AppLink>
                                            </Button>
                                        ),
                                },
                            ]}
                        />
                    ) : queueUnread ? (
                        <QueueUnread onRetry={() => void queue.refetch()} />
                    ) : (
                        <EmptyState
                            title="Nothing in flight"
                            hint="A job appears here the moment the runtime queues a deployment."
                        />
                    )}
                </Section>

                <div id="dead-letters" className="scroll-mt-24">
                    <Section
                        title="Dead letters"
                        description={deadLetterDescription}
                    >
                        {deadLetters.isError && deadLetterData === undefined ? (
                            <ReadError
                                what="the dead-letter queue"
                                onRetry={() => void deadLetters.refetch()}
                            />
                        ) : deadLetters.isPending &&
                          deadLetterData === undefined ? (
                            <Skeleton className="h-32 w-full" />
                        ) : deadLetterDenied ? (
                            <EmptyState
                                title="You may not read the dead letters"
                                hint="This caller was refused the dead-letter list. Ask an administrator for a platform operator role."
                            />
                        ) : (
                            <>
                                {deadLetterNamesUnread ? (
                                    <NotChecked
                                        sources={deadLetterSources}
                                        onRetry={() =>
                                            void deadLetters.refetch()
                                        }
                                    />
                                ) : null}
                                <DataTable
                                    caption="Dead-lettered deployment jobs"
                                    rows={deadLetterData?.items ?? []}
                                    getRowId={(row) => row.id}
                                    columns={deadLetterColumns}
                                    rowActions={deadLetterRowActions}
                                    rowActionsLabel={(row) =>
                                        `Actions for ${row.serviceName ?? row.id}`
                                    }
                                    link={AppLink}
                                    pending={deadLetters.isFetching}
                                    notChecked={
                                        deadLetterUnread ? (
                                            <NotChecked
                                                sources={deadLetterSources}
                                                onRetry={() =>
                                                    void deadLetters.refetch()
                                                }
                                            />
                                        ) : undefined
                                    }
                                    toolbar={
                                        <div className="flex flex-wrap items-center gap-3">
                                            <Select
                                                aria-label="Dead-letter reason"
                                                className="w-56"
                                                value={state.reason}
                                                onValueChange={(reason) => {
                                                    set({
                                                        reason: reason as (typeof DEAD_LETTER_REASON_VALUES)[number],
                                                    })
                                                }}
                                                options={
                                                    DEAD_LETTER_REASON_OPTIONS
                                                }
                                            />
                                            <Select
                                                aria-label="Job type"
                                                className="w-48"
                                                value={state.type}
                                                onValueChange={(type) => {
                                                    set({
                                                        type: type as (typeof DEAD_LETTER_TYPE_VALUES)[number],
                                                    })
                                                }}
                                                options={
                                                    DEAD_LETTER_TYPE_OPTIONS
                                                }
                                            />
                                        </div>
                                    }
                                    empty={
                                        deadLetterUnread ? undefined : (
                                            <EmptyState
                                                title={
                                                    deadLetterFiltered
                                                        ? 'No dead letters match'
                                                        : 'No dead letters'
                                                }
                                                hint={
                                                    deadLetterFiltered
                                                        ? 'Change the filters to see the rest of the dead-letter queue.'
                                                        : 'The runtime answered with an empty dead-letter queue.'
                                                }
                                            />
                                        )
                                    }
                                    footer={
                                        deadLetterData === undefined ||
                                        deadLetterUnread ? undefined : (
                                            <Pagination
                                                offset={state.offset}
                                                limit={state.limit}
                                                total={deadLetterData.total}
                                                count={
                                                    deadLetterData.items.length
                                                }
                                                disabled={
                                                    deadLetters.isFetching
                                                }
                                                onOffsetChange={(offset) => {
                                                    set({ offset })
                                                }}
                                                onLimitChange={(limit) => {
                                                    set({ limit, offset: 0 })
                                                }}
                                            />
                                        )
                                    }
                                />
                            </>
                        )}
                    </Section>
                </div>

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
                                    value: slots.running,
                                },
                                {
                                    label: 'Waiting now',
                                    value: slots.waiting,
                                },
                            ]}
                        />
                        <p className="text-muted-foreground mt-3 text-xs">
                            {slots.globalMax === null &&
                            slots.perProject === null
                                ? 'The runtime does not report a concurrency limit today. A missing limit is shown as “Not reported”, never as 0.'
                                : 'The runtime reports the limits it enforces; a missing one is shown as “Not reported”, never as 0. Per-project limits are edited in each project’s settings, and a service’s release policy picks allow, queue or cancel.'}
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
                                    <li key={policy.id} className="py-2">
                                        <div className="flex items-center justify-between gap-3">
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
                                                <Button
                                                    size="sm"
                                                    variant="quiet"
                                                    disabled={
                                                        policy.revision === null
                                                    }
                                                    onClick={() => {
                                                        setEditingPolicy(policy)
                                                    }}
                                                >
                                                    Edit
                                                </Button>
                                            </span>
                                        </div>
                                        {editingPolicy?.id === policy.id ? (
                                            <RetryPolicyEditor
                                                policy={policy}
                                                onCancel={() => {
                                                    setEditingPolicy(null)
                                                }}
                                                onSaved={() => {
                                                    setEditingPolicy(null)
                                                }}
                                                onConflict={() => {
                                                    void queue.refetch()
                                                }}
                                            />
                                        ) : null}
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
                                                project.limit ?? perProjectLimit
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

            <ConfirmDialog
                open={replayTarget !== null}
                onOpenChange={(open) => {
                    if (!open) {
                        setReplayTarget(null)
                        setReplayReason('')
                    }
                }}
                title={
                    replayTarget === null
                        ? 'Replay dead-letter job?'
                        : `Replay the ${replayTarget.type} job for ${replayTarget.serviceName ?? replayTarget.id.slice(0, 8)}?`
                }
                consequence={
                    replayTarget === null
                        ? 'The job is put back on the queue and runs again.'
                        : `The job is put back on the deployment queue and runs again for ${replayTarget.serviceName ?? replayTarget.serviceId ?? 'this service'}. It already failed ${String(replayTarget.attempts)} of ${String(replayTarget.maxAttempts)} attempts.`
                }
                confirmLabel="Replay job"
                destructive={false}
                confirmPhrase={
                    replayTarget === null
                        ? undefined
                        : (replayTarget.serviceName ??
                          replayTarget.id.slice(0, 8))
                }
                onConfirm={() =>
                    replayTarget === null
                        ? undefined
                        : replay
                              .mutateAsync({
                                  deadLetterJobId: replayTarget.id,
                                  ...(replayReason.trim() === ''
                                      ? {}
                                      : { reason: replayReason.trim() }),
                              })
                              .then(() => {
                                  setReplayTarget(null)
                                  setReplayReason('')
                              })
                }
                pending={replay.pending}
            >
                <Field
                    label="Reason"
                    optional
                    hint="Stored with the replay, so the record says why the job runs again."
                >
                    <Textarea
                        rows={3}
                        value={replayReason}
                        onChange={(event) => {
                            setReplayReason(event.target.value)
                        }}
                    />
                </Field>
            </ConfirmDialog>
        </PageFrame>
    )
}

const RETRY_STRATEGY_OPTIONS = [
    { value: 'fixed', label: 'Fixed delay' },
    { value: 'linear', label: 'Linear backoff' },
    { value: 'exponential', label: 'Exponential backoff' },
    { value: 'exponential_jitter', label: 'Exponential with jitter' },
] as const

function RetryPolicyEditor({
    policy,
    onCancel,
    onSaved,
    onConflict,
}: {
    policy: ReleaseQueuePolicy
    onCancel: () => void
    onSaved: () => void
    onConflict: () => void
}) {
    const update = useUpdateQueueRetryPolicy()
    const [maxAttempts, setMaxAttempts] = useState(String(policy.maxAttempts))
    const [strategy, setStrategy] = useState(String(policy.strategy))
    const [initialBackoffMs, setInitialBackoffMs] = useState(
        String(policy.initialBackoffMs)
    )
    const [maxBackoffMs, setMaxBackoffMs] = useState(
        String(policy.maxBackoffMs)
    )
    const [multiplier, setMultiplier] = useState(String(policy.multiplier))
    const [jitterRatio, setJitterRatio] = useState(String(policy.jitterRatio))
    const [enabled, setEnabled] = useState(policy.enabled)
    const [error, setError] = useState<string | null>(null)

    const attempts = Number(maxAttempts)
    const initial = Number(initialBackoffMs)
    const maximum = Number(maxBackoffMs)
    const factor = Number(multiplier)
    const jitter = Number(jitterRatio)
    const valid =
        Number.isInteger(attempts) &&
        attempts >= 1 &&
        attempts <= 20 &&
        Number.isInteger(initial) &&
        initial >= 0 &&
        initial <= 600_000 &&
        Number.isInteger(maximum) &&
        maximum >= 0 &&
        maximum <= 3_600_000 &&
        Number.isFinite(factor) &&
        factor >= 1 &&
        factor <= 10 &&
        Number.isFinite(jitter) &&
        jitter >= 0 &&
        jitter <= 1

    const save = async () => {
        setError(null)
        try {
            await update.mutateAsync({
                policyId: policy.id,
                body: {
                    label: policy.label,
                    ...(policy.jobType === null
                        ? {}
                        : { jobType: policy.jobType }),
                    ...(policy.nodeType === null ||
                    policy.nodeType === undefined
                        ? {}
                        : {
                              nodeType: policy.nodeType as never,
                          }),
                    ...(policy.taskType === null ||
                    policy.taskType === undefined
                        ? {}
                        : { taskType: policy.taskType as never }),
                    maxAttempts: attempts,
                    strategy: strategy as ReleaseQueuePolicy['strategy'],
                    initialBackoffMs: initial,
                    maxBackoffMs: maximum,
                    multiplier: factor,
                    jitterRatio: jitter,
                    retryableErrorCodes: [
                        ...(policy.retryableErrorCodes ?? []),
                    ],
                    nonRetryableErrorCodes: [
                        ...(policy.nonRetryableErrorCodes ?? []),
                    ],
                    enabled,
                    metadata: policy.metadata ?? null,
                    expectedRevision: policy.revision ?? 1,
                },
            })
            onSaved()
        } catch (cause) {
            const message = errorMessage(cause)
            setError(message)
            if (
                /changed since it was read|expected revision|conflict/i.test(
                    message
                )
            ) {
                onConflict()
            }
        }
    }

    return (
        <div className="border-border mt-3 space-y-4 rounded-lg border p-3">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <Field label="Attempts" hint="Whole number from 1 to 20.">
                    <TextInput
                        value={maxAttempts}
                        inputMode="numeric"
                        mono
                        onChange={(event) => {
                            setMaxAttempts(event.target.value)
                        }}
                    />
                </Field>
                <Field label="Backoff strategy">
                    <Select
                        value={strategy}
                        onValueChange={setStrategy}
                        options={[...RETRY_STRATEGY_OPTIONS]}
                    />
                </Field>
                <Field label="Initial backoff (ms)" hint="0 to 600000.">
                    <TextInput
                        value={initialBackoffMs}
                        inputMode="numeric"
                        mono
                        onChange={(event) => {
                            setInitialBackoffMs(event.target.value)
                        }}
                    />
                </Field>
                <Field label="Maximum backoff (ms)" hint="0 to 3600000.">
                    <TextInput
                        value={maxBackoffMs}
                        inputMode="numeric"
                        mono
                        onChange={(event) => {
                            setMaxBackoffMs(event.target.value)
                        }}
                    />
                </Field>
                <Field label="Multiplier" hint="1 to 10.">
                    <TextInput
                        value={multiplier}
                        inputMode="decimal"
                        mono
                        onChange={(event) => {
                            setMultiplier(event.target.value)
                        }}
                    />
                </Field>
                <Field label="Jitter ratio" hint="0 to 1.">
                    <TextInput
                        value={jitterRatio}
                        inputMode="decimal"
                        mono
                        onChange={(event) => {
                            setJitterRatio(event.target.value)
                        }}
                    />
                </Field>
            </div>
            <Field label="Enabled">
                <Switch
                    checked={enabled}
                    onCheckedChange={setEnabled}
                    label="Use this retry policy"
                />
            </Field>
            {error === null ? null : (
                <InlineAlert
                    tone="danger"
                    title="The retry policy was not saved"
                >
                    {error}
                </InlineAlert>
            )}
            <div className="flex justify-end gap-2">
                <Button
                    size="sm"
                    variant="secondary"
                    disabled={update.pending}
                    onClick={onCancel}
                >
                    Cancel
                </Button>
                <Button
                    size="sm"
                    variant="primary"
                    loading={update.pending}
                    disabled={!valid}
                    onClick={() => {
                        void save()
                    }}
                >
                    Save retry policy
                </Button>
            </div>
        </div>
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

function QueueUnread({ onRetry }: { onRetry: () => void }) {
    return (
        <EmptyState
            title="The queue could not be read"
            hint="This is not an empty queue: the runtime did not answer. Try again, and check that the API is reachable if it keeps failing."
            action={
                <Button size="sm" onClick={onRetry}>
                    Try again
                </Button>
            }
        />
    )
}
