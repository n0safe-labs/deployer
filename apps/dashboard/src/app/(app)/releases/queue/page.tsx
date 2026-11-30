'use client'

import { useQueueSnapshot, useSaveLimits } from '@/domains/jobs/hooks'
import { policyIdFor } from '@/domains/jobs/mock-data'
import { AppLink } from '@/lib/app-link'
import { PreviewNote } from '@/mocks/preview-note'

import {
    Badge,
    Button,
    DataTable,
    EmptyState,
    Field,
    InlineAlert,
    KeyValueList,
    NotChecked,
    PageFrame,
    PageHeader,
    Panel,
    ProgressBar,
    ReadError,
    rules,
    Section,
    Skeleton,
    StatusMark,
    TextInput,
    Time,
    useFormState,
} from '@deployer/ui/dashboard'

import { ReleasesTabs } from '@/domains/releases/components/releases-tabs'

/**
 * The release queue: what the platform is building or rolling out right now, and the
 * limits that decide how much it does at once.
 *
 * The releases in flight are REAL (`releases.list` per status, polled). The queue
 * internals — which slot a release is waiting for, the limits, the retry policy it
 * will use — are sample data until the runtime reports them.
 */

const STATUS_TONE: Record<string, 'live' | 'motion' | 'fault' | 'idle'> = {
    queued: 'idle',
    building: 'motion',
    deploying: 'motion',
    succeeded: 'live',
    failed: 'fault',
    cancelled: 'idle',
    rolled_back: 'fault',
}

export default function ReleaseQueuePage() {
    const queue = useQueueSnapshot()
    const saveLimits = useSaveLimits()

    if (queue.failed) {
        return (
            <PageFrame>
                <ReadError
                    what="the releases in flight"
                    onRetry={() => void queue.refetch()}
                />
            </PageFrame>
        )
    }

    const snapshot = queue.snapshot
    const rows = queue.rows
    const building = rows.filter((row) => row.status === 'building').length
    const deploying = rows.filter((row) => row.status === 'deploying').length
    const waiting = rows.filter((row) => row.status === 'queued').length

    return (
        <PageFrame>
            <PageHeader
                title="Release queue"
                description="What the platform is building or rolling out, and how much it runs at once."
                actions={
                    <Button size="sm" variant="secondary" asChild>
                        <AppLink href="/releases">All releases</AppLink>
                    </Button>
                }
            />
            <ReleasesTabs pendingApprovals={undefined} />

            <div className="mt-6 space-y-6">
                <PreviewNote what="Waiting slots, limits and retry policy">
                    <p>
                        Releases are real and refresh every 5s; limits and slots
                        are sample data.
                    </p>
                </PreviewNote>

                {queue.unread.length > 0 ? (
                    <NotChecked
                        sources={queue.unread}
                        onRetry={() => void queue.refetch()}
                    />
                ) : null}

                <Section
                    title="Now"
                    description="Across every project on this platform."
                >
                    <div className="grid gap-3 sm:grid-cols-3">
                        <Panel title="Building">
                            <p className="text-3xl font-semibold tabular-nums">
                                {building}
                            </p>
                            {/* The old line read "of N running", comparing releases building with
                                releases not finished: two different units. Say what is counted. */}
                            <p className="text-muted-foreground text-xs">
                                {building === 1
                                    ? 'release building now'
                                    : 'releases building now'}
                            </p>
                        </Panel>
                        <Panel title="Rolling out">
                            <p className="text-3xl font-semibold tabular-nums">
                                {deploying}
                            </p>
                            <p className="text-muted-foreground text-xs">
                                releases rolling out new containers
                            </p>
                        </Panel>
                        <Panel title="Waiting">
                            <p className="text-3xl font-semibold tabular-nums">
                                {waiting}
                            </p>
                            <p className="text-muted-foreground text-xs">
                                {waiting === 1
                                    ? 'release waiting for a slot'
                                    : 'releases waiting for a slot'}
                            </p>
                        </Panel>
                    </div>
                </Section>

                <Section
                    title="In flight"
                    description="Queued, building and rolling out. Oldest first."
                >
                    {queue.isPending ? (
                        <Skeleton className="h-32 w-full" />
                    ) : rows.length === 0 ? (
                        <EmptyState
                            title="Nothing in flight"
                            hint="A release appears here the moment it is triggered."
                        />
                    ) : (
                        <DataTable
                            caption="Releases in flight"
                            rows={rows}
                            getRowId={(row) => row.id}
                            columns={[
                                {
                                    id: 'name',
                                    header: 'Release',
                                    primary: true,
                                    cell: (row) => (
                                        <span className="flex flex-col">
                                            <span className="font-medium">
                                                {row.name}
                                            </span>
                                            <span className="text-muted-foreground text-xs">
                                                {row.projectName ??
                                                    'Unknown project'}{' '}
                                                · {row.environment}
                                            </span>
                                        </span>
                                    ),
                                },
                                {
                                    id: 'status',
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
                                            {row.progressPercent ===
                                            null ? null : (
                                                <ProgressBar
                                                    value={row.progressPercent}
                                                    label="Release progress"
                                                    showValue
                                                />
                                            )}
                                        </span>
                                    ),
                                },
                                {
                                    id: 'policy',
                                    header: 'Retry policy',
                                    cell: (row) => (
                                        <Badge>
                                            {policyIdFor(row.environment)}
                                        </Badge>
                                    ),
                                },
                                {
                                    id: 'waiting',
                                    header: 'Waiting since',
                                    cell: (row) => (
                                        <Time value={row.createdAt} />
                                    ),
                                },
                                {
                                    id: 'open',
                                    header: '',
                                    cell: (row) => (
                                        <Button
                                            size="sm"
                                            variant="quiet"
                                            asChild
                                        >
                                            <AppLink
                                                href={`/releases/${row.id}`}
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
                    description="How many builds run at once. A release over the limit waits for a slot."
                >
                    <LimitsPanel
                        limits={queue.limits}
                        saving={saveLimits.pending}
                        saveError={saveLimits.isError}
                        onSave={(next) => {
                            saveLimits.mutate(next)
                        }}
                    />
                    {snapshot.projects.length === 0 ? null : (
                        <Panel title="Per project" className="mt-3">
                            <ul className="divide-border divide-y text-sm">
                                {snapshot.projects
                                    .slice(0, 6)
                                    .map((project) => (
                                        <li
                                            key={project.key}
                                            className="flex items-center justify-between gap-3 py-2"
                                        >
                                            <span className="truncate">
                                                {project.name}
                                            </span>
                                            <span className="text-muted-foreground shrink-0 tabular-nums">
                                                {project.running} running ·{' '}
                                                {project.queued} waiting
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

/**
 * Two numbers with one invariant: a project cannot be allowed more builds than the platform
 * as a whole. The old version saved on every blur, so leaving a field unchanged still fired
 * "limits saved", and typing `0` kept the `0` on screen while the store quietly stored `1`.
 */
function LimitsPanel({
    limits,
    saving,
    saveError,
    onSave,
}: {
    limits: { globalMax: number; perProject: number }
    saving: boolean
    saveError: boolean
    onSave: (limits: { globalMax: number; perProject: number }) => void
}) {
    const form = useFormState({
        initial: {
            globalMax: String(limits.globalMax),
            perProject: String(limits.perProject),
        },
        rules: {
            globalMax: [
                rules.required('Enter a limit'),
                rules.intBetween(1, 64),
            ],
            perProject: [
                rules.required('Enter a limit'),
                rules.intBetween(1, 64),
            ],
        },
        validate: (values) => {
            const global = Number(values.globalMax)
            const perProject = Number(values.perProject)
            if (!Number.isFinite(global) || !Number.isFinite(perProject))
                return {}
            return perProject > global
                ? {
                      perProject: `Lower it to ${String(global)} or fewer, or raise the platform-wide limit`,
                  }
                : {}
        },
    })

    return (
        <Panel title="Concurrency">
            <form
                className="space-y-3"
                onSubmit={form.submit((values) => {
                    onSave({
                        globalMax: Number(values.globalMax),
                        perProject: Number(values.perProject),
                    })
                    form.reset(values)
                })}
            >
                <div className="grid max-w-xl gap-3 sm:grid-cols-2">
                    <Field
                        label="Platform-wide"
                        error={form.error('globalMax')}
                        required
                    >
                        <TextInput
                            {...form.bind('globalMax')}
                            type="number"
                            min={1}
                            max={64}
                            inputMode="numeric"
                        />
                    </Field>
                    <Field
                        label="Per project"
                        error={form.error('perProject')}
                        required
                    >
                        <TextInput
                            {...form.bind('perProject')}
                            type="number"
                            min={1}
                            max={64}
                            inputMode="numeric"
                        />
                    </Field>
                </div>
                <p className="text-muted-foreground text-xs">
                    A project can never be allowed more builds than the
                    platform-wide limit.
                </p>
                <div className="flex gap-2">
                    <Button type="submit" disabled={!form.dirty || saving}>
                        {saving ? 'Saving…' : 'Save limits'}
                    </Button>
                    <Button
                        type="button"
                        variant="quiet"
                        disabled={!form.dirty || saving}
                        onClick={() => {
                            form.reset()
                        }}
                    >
                        Reset
                    </Button>
                </div>
            </form>
            {saveError ? (
                <InlineAlert
                    tone="danger"
                    title="The limits could not be saved"
                    className="mt-3"
                >
                    Try again in a moment.
                </InlineAlert>
            ) : null}
            <p className="text-muted-foreground mt-3 text-xs">
                Applies to releases started after the change; work already
                running is not interrupted.
            </p>
        </Panel>
    )
}
