'use client'

import { RefreshCw } from 'lucide-react'
import { useParams } from 'next/navigation'
import { useMemo, useState } from 'react'

import {
    Badge,
    Breadcrumbs,
    Button,
    CountBadge,
    DataTable,
    EmptyState,
    InlineAlert,
    LogViewer,
    MonoId,
    NotChecked,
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
    Tooltip,
    type LogLine,
    type SortState,
} from '@deployer/ui/dashboard'

import {
    useFleetPlacementNodes,
    useFleetSwarmService,
    type FleetSwarmLogLine,
    type FleetSwarmService,
    type FleetSwarmTask,
} from '@/domains/fleet/hooks/swarm-hooks'
import {
    ServiceActionHost,
    type ServiceActionKind,
    type ServiceActionTarget,
} from '@/domains/swarm/components/service-actions'
import { SwarmDataPanel } from '@/domains/swarm/components/swarm-data-panel'
import {
    replicaPercent,
    replicaTone,
    taskMark,
    updateMark,
} from '@/domains/swarm/model'
import { AppLink } from '@/lib/nav/app-link'
import { param } from '@/lib/url-state/search-params/search-params'
import { useUrlState } from '@/lib/url-state/use-search-param'
import { Fleet, FleetNetworks, FleetServices } from '@/routes'
import { usePush } from '@/routes/hooks'

import { FleetTabs } from '../../_components/fleet-tabs'
import { formatLogTime } from '../../../../../domains/fleet/log-time'

const TABS = ['tasks', 'configuration', 'data', 'logs', 'history'] as const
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

const TERMINAL = new Set([
    'complete',
    'failed',
    'shutdown',
    'rejected',
    'remove',
    'orphaned',
])

/** Past tasks are the ones the engine no longer wants running. */
function isHistoricTask(task: FleetSwarmTask): boolean {
    return task.desiredState === 'shutdown' || TERMINAL.has(task.state)
}

function sortTasks(
    rows: readonly FleetSwarmTask[],
    sort: SortState | null
): FleetSwarmTask[] {
    if (sort === null) return [...rows]
    const factor = sort.direction === 'asc' ? 1 : -1
    return [...rows].sort((a, b) => {
        if (sort.id === 'updatedAt') {
            // A task the engine has not stamped yet stays at the end, whichever direction.
            if (a.updatedAt === null) return b.updatedAt === null ? 0 : 1
            if (b.updatedAt === null) return -1
            return a.updatedAt.localeCompare(b.updatedAt) * factor
        }
        if (sort.id === 'state') return a.state.localeCompare(b.state) * factor
        return 0
    })
}

// ─── Tabs ───────────────────────────────────────────────────────────────────

function TasksTab({
    tasks,
    past,
    onPastChange,
    unread,
}: {
    tasks: FleetSwarmTask[]
    past: boolean
    onPastChange: (past: boolean) => void
    unread: boolean
}) {
    const [sort, setSort] = useState<SortState | null>({
        id: 'updatedAt',
        direction: 'desc',
    })
    const rows = useMemo(
        () =>
            sortTasks(
                past ? tasks : tasks.filter((task) => !isHistoricTask(task)),
                sort
            ),
        [tasks, past, sort]
    )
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
                            <MonoId
                                value={task.id}
                                short={12}
                                label="task id"
                            />
                            <span className="text-muted-foreground text-xs">
                                slot{' '}
                                {task.slot === null ? '—' : String(task.slot)}
                            </span>
                        </span>
                    ),
                },
                {
                    id: 'node',
                    header: 'Node',
                    cell: (task) => task.nodeName ?? '—',
                },
                {
                    id: 'image',
                    header: 'Image',
                    hideBelow: 'lg',
                    cell: (task) => (
                        <span className="font-mono text-xs">{task.image}</span>
                    ),
                },
                {
                    id: 'desired',
                    header: 'Desired',
                    hideBelow: 'md',
                    cell: (task) => (
                        <StatusMark
                            tone={
                                task.desiredState === 'running'
                                    ? 'live'
                                    : 'idle'
                            }
                            word={
                                task.desiredState === 'running'
                                    ? 'Running'
                                    : 'Shutdown'
                            }
                        />
                    ),
                },
                {
                    id: 'state',
                    header: 'Current',
                    sortable: true,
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
                            <span className="text-fault text-sm">
                                {task.error}
                            </span>
                        ),
                },
                {
                    id: 'updatedAt',
                    header: 'Updated',
                    align: 'end',
                    sortable: true,
                    hideBelow: 'sm',
                    cell: (task) =>
                        task.updatedAt === null ? (
                            '—'
                        ) : (
                            <Time value={task.updatedAt} />
                        ),
                },
            ]}
            sort={sort}
            onSortChange={setSort}
            toolbar={
                <SegmentedControl
                    aria-label="Which tasks to list"
                    size="sm"
                    value={past ? 'all' : 'current'}
                    onValueChange={(value) => {
                        onPastChange(value === 'all')
                    }}
                    options={[
                        { value: 'current', label: 'Current' },
                        { value: 'all', label: 'With past tasks' },
                    ]}
                />
            }
            notChecked={
                unread ? <NotChecked sources={['the tasks']} /> : undefined
            }
            empty={
                <EmptyState
                    title={past ? 'No tasks' : 'No current tasks'}
                    hint={
                        past
                            ? 'The engine reports no task for this service, current or past.'
                            : 'Tasks appear once the swarm schedules this service onto a node. Switch to With past tasks to see the ones it replaced.'
                    }
                />
            }
        />
    )
}

function ConfigurationTab({ service }: { service: FleetSwarmService }) {
    return (
        <div className="space-y-6">
            <Panel
                title="Networks"
                meta={<CountBadge count={service.networks.length} />}
            >
                {service.networks.length === 0 ? (
                    <EmptyState
                        title="No network"
                        hint="The service is not attached to a network the engine reports."
                    />
                ) : (
                    <ul className="divide-border divide-y text-sm">
                        {service.networks.map((network) => (
                            <li
                                key={network}
                                className="flex items-center justify-between gap-3 px-4 py-3"
                            >
                                <span>{network}</span>
                                <AppLink
                                    href={FleetNetworks(undefined, { network })}
                                    className="text-primary hover:underline"
                                >
                                    Inspect network
                                </AppLink>
                            </li>
                        ))}
                    </ul>
                )}
            </Panel>
        </div>
    )
}

function LogsTab({
    serviceName,
    logs,
    pending,
    isError,
    unread,
    onRetry,
    onRefresh,
    refreshing,
}: {
    serviceName: string
    logs: FleetSwarmLogLine[]
    pending: boolean
    isError: boolean
    unread: boolean
    onRetry: () => void
    onRefresh: () => void
    refreshing: boolean
}) {
    const [q, setQ] = useState('')
    const lines = useMemo<LogLine[]>(
        () =>
            logs.map((line) => ({
                id: line.id,
                at: formatLogTime(line.at),
                level: line.level,
                text: line.text,
            })),
        [logs]
    )
    return (
        <Panel
            title="Logs from this node's tasks"
            description="The last lines of up to five running task containers on this node, merged by time. Tasks on other nodes are not read, and the API keeps no log history."
            meta={
                pending ? (
                    <StatusMark tone="motion" word="Reading" />
                ) : (
                    <StatusMark tone="idle" word="Snapshot" />
                )
            }
            actions={
                <Button
                    iconStart={<RefreshCw aria-hidden />}
                    loading={refreshing}
                    onClick={onRefresh}
                >
                    Refresh
                </Button>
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
            {unread ? (
                <NotChecked
                    sources={[
                        lines.length === 0
                            ? 'the output of the running tasks'
                            : 'the output of some running tasks (at most five; this node only)',
                    ]}
                    onRetry={onRetry}
                />
            ) : null}
            {isError && lines.length === 0 ? (
                <ReadError what="the logs" onRetry={onRetry} />
            ) : lines.length === 0 && unread ? null : (
                <LogViewer
                    label={`Logs of ${serviceName}`}
                    lines={lines}
                    query={q.trim()}
                    lineNumbers
                    className="rounded-none border-0"
                    emptyLabel={
                        pending
                            ? 'Reading the logs'
                            : 'No task is running, or the engine kept no output for it.'
                    }
                />
            )}
        </Panel>
    )
}

function HistoryTab({ tasks }: { tasks: FleetSwarmTask[] }) {
    const past = tasks.filter(isHistoricTask)
    return (
        <div className="space-y-6">
            <Panel
                title="Past tasks"
                meta={<CountBadge count={past.length} />}
                description="The engine keeps the last tasks of each slot so you can see why one stopped."
            >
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
                            cell: (task) => (
                                <MonoId
                                    value={task.id}
                                    short={12}
                                    label="task id"
                                />
                            ),
                        },
                        {
                            id: 'node',
                            header: 'Node',
                            cell: (task) => task.nodeName ?? '—',
                        },
                        {
                            id: 'state',
                            header: 'Ended as',
                            cell: (task) => (
                                <StatusMark {...taskMark(task.state)} />
                            ),
                        },
                        {
                            id: 'error',
                            header: 'Error',
                            hideBelow: 'md',
                            cell: (task) =>
                                task.error === null ? (
                                    '—'
                                ) : (
                                    <span className="text-fault text-sm">
                                        {task.error}
                                    </span>
                                ),
                        },
                        {
                            id: 'age',
                            header: 'Updated',
                            align: 'end',
                            hideBelow: 'sm',
                            cell: (task) =>
                                task.updatedAt === null ? (
                                    '—'
                                ) : (
                                    <Time value={task.updatedAt} />
                                ),
                        },
                    ]}
                    empty={
                        <EmptyState
                            title="No past tasks"
                            hint="Tasks that were replaced or stopped appear here."
                        />
                    }
                />
            </Panel>
        </div>
    )
}

// ─── Page ───────────────────────────────────────────────────────────────────

export default function FleetServiceDetailPage() {
    const params = useParams<{ serviceName: string }>()
    const name = safeDecode(params.serviceName)
    const pushFleetServices = usePush(FleetServices)
    const { state, set } = useUrlState(VIEW)
    const query = useFleetSwarmService(name)
    const { nodes } = useFleetPlacementNodes()
    const [target, setTarget] = useState<ServiceActionTarget | null>(null)
    const detail = query.data
    const service = detail?.service ?? null
    const tasks = detail?.tasks ?? []
    const logs = detail?.logs ?? []
    const request = (action: ServiceActionKind) => {
        if (service) setTarget({ service, action })
    }

    const crumbs = (
        <Breadcrumbs
            link={AppLink}
            items={[
                { label: 'Fleet', href: Fleet() },
                { label: 'Services', href: FleetServices() },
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
                    <ReadError
                        what="the service"
                        onRetry={() => void query.refetch()}
                    />
                ) : query.isPending ? (
                    <div className="space-y-3" aria-busy="true">
                        <Skeleton className="h-24 w-full" />
                        <Skeleton className="h-48 w-full" />
                    </div>
                ) : detail?.notChecked.includes('services') ? (
                    <ReadError
                        what="the services"
                        onRetry={() => void query.refetch()}
                    />
                ) : (
                    <EmptyState
                        title={`No service named ${name}`}
                        hint="It may have been removed, or it never ran in this swarm."
                        action={
                            <Button asChild variant="secondary">
                                <AppLink href={FleetServices()}>
                                    Back to services
                                </AppLink>
                            </Button>
                        }
                    />
                )}
            </PageFrame>
        )
    }

    const mark = updateMark(service.updateState)
    const percent = replicaPercent(service.runningTasks, service.desiredTasks)
    // A paused update is the engine saying a task failed; the first error explains it. The
    // contract keeps no failure history, so this is the only current-failure signal available.
    const failingTask =
        service.updateState === 'paused'
            ? tasks.find((task) => task.error !== null)
            : undefined
    const currentCount = tasks.filter((task) => !isHistoricTask(task)).length

    return (
        <PageFrame>
            <PageHeader
                title={service.name}
                breadcrumbs={crumbs}
                meta={
                    <div className="flex flex-wrap items-center gap-3">
                        <StatusMark {...mark} />
                        <Badge>
                            {service.mode === 'global'
                                ? 'Global'
                                : 'Replicated'}
                        </Badge>
                    </div>
                }
                actions={
                    <>
                        <Button
                            variant="secondary"
                            loading={query.isFetching}
                            onClick={() => void query.refetch()}
                        >
                            <RefreshCw aria-hidden />
                            Refresh
                        </Button>
                        <Button
                            variant="secondary"
                            disabled={service.mode === 'global'}
                            onClick={() => {
                                request('scale')
                            }}
                        >
                            Scale
                        </Button>
                        <Tooltip content="The fleet contract has no force-update procedure yet.">
                            <span
                                tabIndex={0}
                                className="inline-block rounded-md"
                            >
                                <Button variant="secondary" disabled>
                                    Force update
                                </Button>
                            </span>
                        </Tooltip>
                        <Button
                            variant="secondary"
                            onClick={() => {
                                request('rollback')
                            }}
                        >
                            Roll back
                        </Button>
                        <Button
                            variant="danger"
                            onClick={() => {
                                request('remove')
                            }}
                        >
                            Remove service
                        </Button>
                    </>
                }
            />
            <FleetTabs />

            <Panel padded>
                <div className="space-y-4">
                    <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
                        <span className="text-lg tabular-nums">
                            {service.runningTasks} of {service.desiredTasks}{' '}
                            {service.desiredTasks === 1
                                ? 'replica'
                                : 'replicas'}{' '}
                            running
                        </span>
                        <span className="text-muted-foreground text-sm">
                            on{' '}
                            <span className="text-foreground">
                                {service.image}
                            </span>
                        </span>
                    </div>
                    <ProgressBar
                        label={`${service.name}: ${String(service.runningTasks)} of ${String(service.desiredTasks)} replicas running`}
                        value={percent}
                        tone={replicaTone(
                            service.runningTasks,
                            service.desiredTasks,
                            service.updateState
                        )}
                    />
                    <p className="text-muted-foreground text-sm">
                        {service.updateMessage ?? mark.word}
                    </p>
                    {failingTask ? (
                        <InlineAlert
                            tone="danger"
                            title="The update is paused because a task failed"
                            action={
                                <Button
                                    size="sm"
                                    variant="secondary"
                                    onClick={() => {
                                        request('rollback')
                                    }}
                                >
                                    Roll back
                                </Button>
                            }
                        >
                            {failingTask.error ?? 'A task failed.'} Open the
                            logs to see why, then roll back once it is fixed.
                        </InlineAlert>
                    ) : null}
                </div>
            </Panel>

            <SegmentedControl
                aria-label="Service view"
                value={state.tab}
                onValueChange={(tab) => {
                    set({ tab: tab as (typeof TABS)[number] })
                }}
                options={[
                    {
                        value: 'tasks',
                        label: `Tasks (${String(currentCount)})`,
                    },
                    { value: 'configuration', label: 'Configuration' },
                    { value: 'data', label: 'Secrets & configs' },
                    { value: 'logs', label: 'Logs' },
                    { value: 'history', label: 'History' },
                ]}
            />

            {state.tab === 'tasks' ? (
                <TasksTab
                    tasks={tasks}
                    past={state.past}
                    onPastChange={(past) => {
                        set({ past })
                    }}
                    unread={detail?.notChecked.includes('tasks') ?? false}
                />
            ) : state.tab === 'configuration' ? (
                <ConfigurationTab service={service} />
            ) : state.tab === 'data' ? (
                <SwarmDataPanel serviceName={service.name} />
            ) : state.tab === 'logs' ? (
                <LogsTab
                    serviceName={service.name}
                    logs={logs}
                    pending={query.isPending}
                    isError={query.isError}
                    unread={
                        (detail?.notChecked.includes('logs') ?? false) ||
                        (detail?.notChecked.includes('tasks') ?? false)
                    }
                    onRetry={() => void query.refetch()}
                    onRefresh={() => void query.refetch()}
                    refreshing={query.isFetching}
                />
            ) : (
                <HistoryTab tasks={tasks} />
            )}

            <ServiceActionHost
                target={target}
                nodes={nodes}
                onClose={() => {
                    setTarget(null)
                }}
                onRemoved={() => {
                    pushFleetServices({})
                }}
            />
        </PageFrame>
    )
}
