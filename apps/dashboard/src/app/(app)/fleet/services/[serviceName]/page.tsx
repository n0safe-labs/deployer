'use client'

import { Pause, Play } from 'lucide-react'
import { useParams, useRouter } from 'next/navigation'
import { useMemo, useState } from 'react'

import {
    ServiceActionHost,
    type ServiceActionKind,
    type ServiceActionTarget,
} from '@/domains/swarm/components/service-actions'
import { useServiceLogs, useSwarmService } from '@/domains/swarm/hooks'
import type { HistoryEntry, SwarmService, SwarmTask } from '@/domains/swarm/mock-data'
import { replicaPercent, replicaTone, taskMark, updateMark } from '@/domains/swarm/model'
import { AppLink } from '@/lib/app-link'
import { param } from '@/lib/url-state'
import { useUrlState } from '@/lib/use-url-state'
import { PreviewBadge, PreviewNote } from '@/mocks/preview-note'

import {
    Badge,
    Breadcrumbs,
    Button,
    CountBadge,
    DataTable,
    Duration,
    EmptyState,
    InlineAlert,
    KeyValueList,
    LogViewer,
    MonoId,
    PageFrame,
    PageHeader,
    Panel,
    ProgressBar,
    ReadError,
    SearchInput,
    SegmentedControl,
    Skeleton,
    StatusMark,
    Time,
    type LogLine,
} from '@deployer/ui/dashboard'

import { FleetTabs } from '../../_components/fleet-tabs'

const TABS = ['tasks', 'configuration', 'logs', 'history'] as const
const VIEW = {
    tab: param.oneOf(TABS, 'tasks'),
    past: param.bool(false),
}

function safeDecode(value: string): string {
    try {
        return decodeURIComponent(value)
    } catch {
        return value
    }
}

const FAILURE_ACTION = {
    pause: 'Pause the update',
    continue: 'Continue with the next batch',
    rollback: 'Roll back automatically',
} as const

const KIND_LABEL: Record<HistoryEntry['kind'], string> = {
    update: 'Update',
    rollback: 'Rollback',
    scale: 'Scale',
    force: 'Forced update',
}

function outcomeMark(outcome: HistoryEntry['outcome']) {
    if (outcome === 'completed') return { tone: 'live' as const, word: 'Completed' }
    if (outcome === 'paused') return { tone: 'fault' as const, word: 'Paused' }
    return { tone: 'idle' as const, word: 'Rolled back' }
}

function clock(iso: string): string {
    return iso.slice(11, 19)
}

// ─── Tabs ───────────────────────────────────────────────────────────────────

function TasksTab({
    tasks,
    past,
    onPastChange,
}: {
    tasks: SwarmTask[]
    past: boolean
    onPastChange: (past: boolean) => void
}) {
    const rows = past ? tasks : tasks.filter((task) => !task.historic)
    return (
        <DataTable
            caption="Tasks of this service"
            rows={rows}
            getRowId={(task) => task.id}
            columns={[
                {
                    id: 'id',
                    header: 'Task',
                    primary: true,
                    cell: (task) => (
                        <span className="flex flex-wrap items-center gap-2">
                            <MonoId value={task.id} short={12} label="task id" />
                            <span className="text-muted-foreground text-xs">slot {task.slot}</span>
                        </span>
                    ),
                },
                { id: 'node', header: 'Node', cell: (task) => task.node },
                {
                    id: 'image',
                    header: 'Image',
                    hideBelow: 'lg',
                    cell: (task) => <span className="font-mono text-xs">{task.image}</span>,
                },
                {
                    id: 'desired',
                    header: 'Desired',
                    hideBelow: 'md',
                    cell: (task) => (
                        <StatusMark
                            tone={task.desiredState === 'running' ? 'live' : 'idle'}
                            word={task.desiredState === 'running' ? 'Running' : 'Shutdown'}
                        />
                    ),
                },
                {
                    id: 'state',
                    header: 'Current',
                    cell: (task) => <StatusMark {...taskMark(task.state)} />,
                },
                {
                    id: 'error',
                    header: 'Error',
                    hideBelow: 'md',
                    cell: (task) =>
                        task.error === null ? (
                            '—'
                        ) : (
                            <span className="text-fault text-sm">{task.error}</span>
                        ),
                },
                {
                    id: 'age',
                    header: 'Age',
                    align: 'end',
                    hideBelow: 'sm',
                    cell: (task) => <Time value={task.createdAt} />,
                },
            ]}
            toolbar={
                <SegmentedControl
                    aria-label="Which tasks to list"
                    size="sm"
                    value={past ? 'all' : 'current'}
                    onValueChange={(value) => onPastChange(value === 'all')}
                    options={[
                        { value: 'current', label: 'Current' },
                        { value: 'all', label: 'With past tasks' },
                    ]}
                />
            }
            empty={
                <EmptyState
                    title="No tasks yet"
                    hint="Tasks appear once the swarm schedules this service onto a node."
                />
            }
        />
    )
}

function ConfigurationTab({ service }: { service: SwarmService }) {
    const config = service.updateConfig
    return (
        <div className="grid gap-6 lg:grid-cols-2">
            <Panel title="Update configuration" padded>
                <KeyValueList
                    items={[
                        {
                            label: 'Parallelism',
                            value:
                                config.parallelism === 0
                                    ? 'All tasks at once'
                                    : `${String(config.parallelism)} ${config.parallelism === 1 ? 'task' : 'tasks'} at a time`,
                        },
                        { label: 'Delay between batches', value: <Duration ms={config.delayMs} /> },
                        { label: 'Monitor period', value: <Duration ms={config.monitorMs} /> },
                        { label: 'On failure', value: FAILURE_ACTION[config.failureAction] },
                        {
                            label: 'Order',
                            value:
                                config.order === 'start-first'
                                    ? 'Start the new task, then stop the old one'
                                    : 'Stop the old task, then start the new one',
                        },
                    ]}
                />
            </Panel>
            <Panel title="Placement" padded>
                <KeyValueList
                    items={[
                        {
                            label: 'Mode',
                            value:
                                service.mode === 'global'
                                    ? 'Global: one task on every eligible node'
                                    : `Replicated: ${String(service.desired)} tasks`,
                        },
                        {
                            label: 'Constraints',
                            value:
                                service.constraints.length === 0 ? (
                                    'None: tasks go to any schedulable node'
                                ) : (
                                    <span className="flex flex-wrap gap-2">
                                        {service.constraints.map((constraint) => (
                                            <Badge key={constraint} className="font-mono text-xs">
                                                {constraint}
                                            </Badge>
                                        ))}
                                    </span>
                                ),
                        },
                        {
                            label: 'Eligible nodes',
                            value: service.nodes.length === 0 ? 'None' : service.nodes.join(', '),
                        },
                        {
                            label: 'Published ports',
                            value:
                                service.ports.length === 0 ? (
                                    'None'
                                ) : (
                                    <span className="font-mono text-xs">{service.ports.join(', ')}</span>
                                ),
                        },
                    ]}
                />
            </Panel>
            <Panel title="Mounts" meta={<CountBadge count={service.mounts.length} />}>
                <DataTable
                    caption="Mounts of this service"
                    rows={service.mounts}
                    getRowId={(mount) => `${mount.source}:${mount.target}`}
                    minWidth={420}
                    maxHeight="none"
                    columns={[
                        {
                            id: 'source',
                            header: 'Source',
                            primary: true,
                            cell: (mount) => <span className="font-mono text-xs">{mount.source}</span>,
                        },
                        {
                            id: 'target',
                            header: 'Target',
                            cell: (mount) => <span className="font-mono text-xs">{mount.target}</span>,
                        },
                        { id: 'type', header: 'Type', cell: (mount) => mount.type === 'volume' ? 'Volume' : 'Bind' },
                        { id: 'mode', header: 'Access', cell: (mount) => (mount.mode === 'ro' ? 'Read only' : 'Read and write') },
                    ]}
                    empty={<EmptyState title="No mounts" hint="This service writes only to its container filesystem." />}
                />
            </Panel>
            <Panel title="Networks" meta={<CountBadge count={service.networks.length} />}>
                <ul className="divide-border divide-y text-sm">
                    {service.networks.map((network) => (
                        <li key={network} className="flex items-center justify-between gap-3 px-4 py-3">
                            <span>{network}</span>
                            <AppLink
                                href={`/fleet/networks?network=${encodeURIComponent(network)}`}
                                className="text-primary hover:underline"
                            >
                                Inspect network
                            </AppLink>
                        </li>
                    ))}
                </ul>
            </Panel>
        </div>
    )
}

function LogsTab({ service }: { service: SwarmService }) {
    const [paused, setPaused] = useState(false)
    const [q, setQ] = useState('')
    const logs = useServiceLogs(service, paused)
    const lines = useMemo<LogLine[]>(
        () =>
            (logs.data ?? []).map((line) => ({
                id: line.id,
                at: clock(line.at),
                level: line.level,
                text: line.text,
            })),
        [logs.data]
    )
    return (
        <Panel
            title="Live output of every task"
            meta={
                paused ? (
                    <StatusMark tone="idle" word="Paused" />
                ) : (
                    <StatusMark tone="live" word="Streaming" />
                )
            }
            actions={
                <div className="flex flex-wrap items-center gap-2">
                    <PreviewBadge />
                    <Button
                        iconStart={paused ? <Play aria-hidden /> : <Pause aria-hidden />}
                        onClick={() => setPaused(!paused)}
                    >
                        {paused ? 'Resume' : 'Pause'}
                    </Button>
                </div>
            }
        >
            <div className="border-border border-b px-4 py-3">
                <SearchInput
                    className="w-full sm:max-w-xs"
                    aria-label="Search the logs"
                    placeholder="Search log lines"
                    value={q}
                    onValueChange={setQ}
                    debounceMs={200}
                />
            </div>
            {logs.isError && lines.length === 0 ? (
                <ReadError what="the logs" onRetry={() => void logs.refetch()} />
            ) : (
                <LogViewer
                    label={`Logs of ${service.name}`}
                    lines={lines}
                    query={q.trim()}
                    lineNumbers
                    className="rounded-none border-0"
                    emptyLabel={
                        logs.isPending
                            ? 'Reading the logs'
                            : 'No task is running, so there is no output. Logs appear when a task starts.'
                    }
                />
            )}
        </Panel>
    )
}

function HistoryTab({ service, tasks }: { service: SwarmService; tasks: SwarmTask[] }) {
    const past = tasks.filter((task) => task.historic)
    return (
        <div className="space-y-6">
            <Panel title="Updates and rollbacks" meta={<CountBadge count={service.history.length} />}>
                <DataTable
                    caption="Update history of this service"
                    rows={service.history}
                    getRowId={(entry) => entry.id}
                    maxHeight="none"
                    columns={[
                        {
                            id: 'at',
                            header: 'When',
                            primary: true,
                            cell: (entry) => <Time value={entry.at} />,
                        },
                        { id: 'kind', header: 'Change', cell: (entry) => KIND_LABEL[entry.kind] },
                        {
                            id: 'spec',
                            header: 'From and to',
                            hideBelow: 'md',
                            cell: (entry) =>
                                entry.from === entry.to ? (
                                    <span className="font-mono text-xs">{entry.to}</span>
                                ) : (
                                    <span className="font-mono text-xs">
                                        {entry.from} → {entry.to}
                                    </span>
                                ),
                        },
                        {
                            id: 'outcome',
                            header: 'Outcome',
                            cell: (entry) => <StatusMark {...outcomeMark(entry.outcome)} />,
                        },
                        {
                            id: 'note',
                            header: 'Note',
                            hideBelow: 'lg',
                            cell: (entry) => entry.note,
                        },
                    ]}
                    empty={<EmptyState title="No updates yet" hint="Updates and rollbacks of this service are listed here." />}
                />
            </Panel>
            <Panel title="Past tasks" meta={<CountBadge count={past.length} />} description="The engine keeps the last tasks of each slot so you can see why one stopped.">
                <DataTable
                    caption="Past tasks of this service"
                    rows={past}
                    getRowId={(task) => task.id}
                    maxHeight="none"
                    columns={[
                        {
                            id: 'id',
                            header: 'Task',
                            primary: true,
                            cell: (task) => <MonoId value={task.id} short={12} label="task id" />,
                        },
                        { id: 'node', header: 'Node', cell: (task) => task.node },
                        {
                            id: 'state',
                            header: 'Ended as',
                            cell: (task) => <StatusMark {...taskMark(task.state)} />,
                        },
                        {
                            id: 'error',
                            header: 'Error',
                            hideBelow: 'md',
                            cell: (task) =>
                                task.error === null ? '—' : <span className="text-fault text-sm">{task.error}</span>,
                        },
                        {
                            id: 'age',
                            header: 'Started',
                            align: 'end',
                            hideBelow: 'sm',
                            cell: (task) => <Time value={task.createdAt} />,
                        },
                    ]}
                    empty={<EmptyState title="No past tasks" hint="Tasks that were replaced or stopped appear here." />}
                />
            </Panel>
        </div>
    )
}

// ─── Page ───────────────────────────────────────────────────────────────────

export default function FleetServiceDetailPage() {
    const params = useParams<{ serviceName: string }>()
    const name = safeDecode(params.serviceName)
    const router = useRouter()
    const { state, set } = useUrlState(VIEW)
    const { query, service, tasks, nodes } = useSwarmService(name)
    const [target, setTarget] = useState<ServiceActionTarget | null>(null)
    const request = (action: ServiceActionKind) => {
        if (service) setTarget({ service, action })
    }

    const crumbs = (
        <Breadcrumbs
            link={AppLink}
            items={[
                { label: 'Fleet', href: '/fleet' },
                { label: 'Services', href: '/fleet/services' },
                { label: name },
            ]}
        />
    )

    if (!service) {
        return (
            <PageFrame>
                <PageHeader title={name} breadcrumbs={crumbs} />
                <FleetTabs />
                {query.isError && !query.data ? (
                    <ReadError what="the service" onRetry={() => void query.refetch()} />
                ) : query.isPending || query.data === undefined ? (
                    <div className="space-y-3" aria-busy="true">
                        <Skeleton className="h-24 w-full" />
                        <Skeleton className="h-48 w-full" />
                    </div>
                ) : (
                    <EmptyState
                        title={`No service named ${name}`}
                        hint="It may have been removed, or it never ran in this swarm."
                        action={
                            <Button asChild variant="secondary">
                                <AppLink href="/fleet/services">Back to services</AppLink>
                            </Button>
                        }
                    />
                )}
            </PageFrame>
        )
    }

    const mark = updateMark(service.update)
    const percent = replicaPercent(service.running, service.desired)
    const failedTasks = tasks.filter((task) => !task.historic && task.error !== null)
    const currentCount = tasks.filter((task) => !task.historic).length

    return (
        <PageFrame>
            <PageHeader
                title={service.name}
                breadcrumbs={crumbs}
                meta={
                    <div className="flex flex-wrap items-center gap-3">
                        <StatusMark {...mark} />
                        <Badge>{service.mode === 'global' ? 'Global' : 'Replicated'}</Badge>
                        <PreviewBadge />
                    </div>
                }
                actions={
                    <>
                        <Button
                            variant="secondary"
                            disabled={service.mode === 'global'}
                            onClick={() => request('scale')}
                        >
                            Scale
                        </Button>
                        <Button variant="secondary" onClick={() => request('force')}>
                            Force update
                        </Button>
                        <Button
                            variant="secondary"
                            disabled={service.previousImage === null}
                            onClick={() => request('rollback')}
                        >
                            Roll back
                        </Button>
                        <Button variant="danger" onClick={() => request('remove')}>
                            Remove service
                        </Button>
                    </>
                }
            />
            <FleetTabs />
            <PreviewNote what="Tasks, update state and logs" />

            <Panel padded>
                <div className="space-y-4">
                    <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
                        <span className="text-lg tabular-nums">
                            {service.running} of {service.desired}{' '}
                            {service.desired === 1 ? 'replica' : 'replicas'} running
                        </span>
                        <span className="text-muted-foreground text-sm">
                            on <span className="text-foreground">{service.image}</span>
                        </span>
                    </div>
                    <ProgressBar
                        label={`${service.name}: ${String(service.running)} of ${String(service.desired)} replicas running`}
                        value={percent}
                        tone={replicaTone(
                            service.running,
                            service.desired,
                            service.moving ? 'updating' : service.update
                        )}
                    />
                    <p className="text-muted-foreground text-sm">{service.updateMessage}</p>
                    {failedTasks.length > 0 && !service.moving ? (
                        <InlineAlert
                            tone="danger"
                            title={`${String(failedTasks.length)} ${failedTasks.length === 1 ? 'task is' : 'tasks are'} failing`}
                            {...(service.previousImage === null
                                ? {}
                                : {
                                      action: (
                                          <Button size="sm" variant="secondary" onClick={() => request('rollback')}>
                                              Roll back
                                          </Button>
                                      ),
                                  })}
                        >
                            {failedTasks[0]?.error ?? 'A task failed.'} Open the logs to see why, then roll
                            back or force an update once it is fixed.
                        </InlineAlert>
                    ) : null}
                </div>
            </Panel>

            <SegmentedControl
                aria-label="Service view"
                value={state.tab}
                onValueChange={(tab) => set({ tab: tab as (typeof TABS)[number] })}
                options={[
                    { value: 'tasks', label: `Tasks (${String(currentCount)})` },
                    { value: 'configuration', label: 'Configuration' },
                    { value: 'logs', label: 'Logs' },
                    { value: 'history', label: 'History' },
                ]}
            />

            {state.tab === 'tasks' ? (
                <TasksTab tasks={tasks} past={state.past} onPastChange={(past) => set({ past })} />
            ) : state.tab === 'configuration' ? (
                <ConfigurationTab service={service} />
            ) : state.tab === 'logs' ? (
                <LogsTab service={service} />
            ) : (
                <HistoryTab service={service} tasks={tasks} />
            )}

            <ServiceActionHost
                target={target}
                nodes={nodes}
                onClose={() => setTarget(null)}
                onRemoved={() => router.push('/fleet/services')}
            />
        </PageFrame>
    )
}
