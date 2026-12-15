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
    type LogLine,
    type SortState,
} from '@deployer/ui/dashboard'

import {
    useFleetServiceProvenance,
    useFleetTasks,
} from '@/domains/fleet/hooks/ops-hooks'
import {
    useFleetPlacementNodes,
    useFleetSwarmService,
    type FleetSwarmLogLine,
    type FleetSwarmService,
    type FleetSwarmTask,
} from '@/domains/fleet/hooks/swarm-hooks'
import {
    nodeHistoryLabel,
    provenanceDetailText,
    taskEventKindLabel,
    taskStateTransition,
} from '@/domains/fleet/models/task-history-model'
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

function HistoryTab({ serviceId }: { serviceId: string }) {
    const tasksQuery = useFleetTasks({
        q: '',
        serviceId,
        limit: 100,
        offset: 0,
    })
    const provenanceQuery = useFleetServiceProvenance({
        serviceId,
        limit: 100,
        offset: 0,
    })
    const taskItems = tasksQuery.data?.items ?? []
    const operations = provenanceQuery.data?.items ?? []
    return (
        <div className="space-y-6">
            <Panel
                title="Task history"
                meta={
                    <CountBadge
                        count={tasksQuery.data?.total ?? taskItems.length}
                    />
                }
                description="Persisted task state observations and state changes for this service, newest first (latest 100)."
            >
                <DataTable
                    caption="Persisted task history of this service"
                    rows={taskItems}
                    getRowId={(item) => item.id}
                    maxHeight="none"
                    loading={tasksQuery.isPending}
                    error={
                        tasksQuery.isError && tasksQuery.data === undefined ? (
                            <ReadError
                                what="the task history"
                                onRetry={() => void tasksQuery.refetch()}
                            />
                        ) : undefined
                    }
                    columns={[
                        {
                            id: 'time',
                            header: 'Time',
                            primary: true,
                            cell: (item) => <Time value={item.occurredAt} />,
                        },
                        {
                            id: 'task',
                            header: 'Task',
                            cell: (item) => (
                                <MonoId
                                    value={item.taskId}
                                    short={12}
                                    label="task id"
                                />
                            ),
                        },
                        {
                            id: 'node',
                            header: 'Node',
                            cell: (item) => nodeHistoryLabel(item),
                        },
                        {
                            id: 'state',
                            header: 'State change',
                            cell: (item) => (
                                <span className="font-mono text-xs">
                                    {taskStateTransition(item)}
                                </span>
                            ),
                        },
                        {
                            id: 'kind',
                            header: 'Kind',
                            cell: (item) => (
                                <Badge>
                                    {taskEventKindLabel(item.eventKind)}
                                </Badge>
                            ),
                        },
                        {
                            id: 'error',
                            header: 'Error',
                            hideBelow: 'md',
                            cell: (item) =>
                                item.error === null ? (
                                    '—'
                                ) : (
                                    <span className="text-fault text-sm">
                                        {item.error}
                                    </span>
                                ),
                        },
                    ]}
                    empty={
                        <EmptyState
                            title="No task history yet"
                            hint="Persisted task observations and transitions for this service appear here once the runtime records them."
                        />
                    }
                />
            </Panel>
            <Panel
                title="Service operations"
                meta={
                    <CountBadge
                        count={provenanceQuery.data?.total ?? operations.length}
                    />
                }
                description="Operator and system operations applied to this service, with actor, source and reason (latest 100)."
            >
                <DataTable
                    caption="Persisted service operations of this service"
                    rows={operations}
                    getRowId={(operation) => operation.id}
                    maxHeight="none"
                    loading={provenanceQuery.isPending}
                    error={
                        provenanceQuery.isError &&
                        provenanceQuery.data === undefined ? (
                            <ReadError
                                what="the service operations"
                                onRetry={() => void provenanceQuery.refetch()}
                            />
                        ) : undefined
                    }
                    columns={[
                        {
                            id: 'time',
                            header: 'Time',
                            primary: true,
                            cell: (operation) => (
                                <Time value={operation.occurredAt} />
                            ),
                        },
                        {
                            id: 'action',
                            header: 'Action',
                            cell: (operation) => (
                                <span className="font-mono text-xs">
                                    {operation.action}
                                </span>
                            ),
                        },
                        {
                            id: 'node',
                            header: 'Node',
                            cell: (operation) => nodeHistoryLabel(operation),
                        },
                        {
                            id: 'actor',
                            header: 'Actor',
                            cell: (operation) =>
                                operation.actorName ?? operation.actorId ?? '—',
                        },
                        {
                            id: 'source',
                            header: 'Source',
                            cell: (operation) => (
                                <Badge>{operation.source}</Badge>
                            ),
                        },
                        {
                            id: 'reason',
                            header: 'Reason',
                            hideBelow: 'lg',
                            cell: (operation) => operation.reason ?? '—',
                        },
                        {
                            id: 'detail',
                            header: 'Detail',
                            hideBelow: 'lg',
                            cell: (operation) => {
                                const detail = provenanceDetailText(
                                    operation.detail
                                )
                                return detail === null ? (
                                    '—'
                                ) : (
                                    <span className="text-muted-foreground block max-w-xs truncate font-mono text-xs">
                                        {detail}
                                    </span>
                                )
                            },
                        },
                    ]}
                    empty={
                        <EmptyState
                            title="No service operations yet"
                            hint="Operator and system operations on this service are recorded here as they happen."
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
    // A paused update is the engine saying a task failed; the first current task error explains
    // it. The persisted failure history lives in the History tab.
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
                        <Button
                            variant="secondary"
                            onClick={() => {
                                request('force')
                            }}
                        >
                            Force update
                        </Button>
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
                <HistoryTab serviceId={service.id} />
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
