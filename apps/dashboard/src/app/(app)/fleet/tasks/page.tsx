'use client'

import { Download, RefreshCw } from 'lucide-react'

import {
    Badge,
    Button,
    DataTable,
    EmptyState,
    MonoId,
    PageFrame,
    PageHeader,
    Pagination,
    Panel,
    ReadError,
    SearchInput,
    SegmentedControl,
    Time,
} from '@deployer/ui/dashboard'

import {
    useFleetServiceProvenance,
    useFleetTasks,
} from '@/domains/fleet/hooks/ops-hooks'
import {
    nodeHistoryLabel,
    provenanceDetailText,
    taskEventKindLabel,
    taskSourceLabel,
    taskStateTransition,
} from '@/domains/fleet/models/task-history-model'
import { param } from '@/lib/url-state/search-params/search-params'
import { useUrlState } from '@/lib/url-state/use-search-param'

import { FleetTabs } from '../_components/fleet-tabs'

const EVENT_KINDS = ['all', 'observed', 'state-change'] as const

const LIST = {
    q: param.string(),
    nodeId: param.string(),
    serviceId: param.string(),
    state: param.string(),
    eventKind: param.oneOf(EVENT_KINDS, 'all'),
    action: param.string(),
    offset: param.int(0, { min: 0 }),
    limit: param.int(50, { min: 1, max: 200 }),
    opOffset: param.int(0, { min: 0 }),
    opLimit: param.int(25, { min: 1, max: 200 }),
}

function download(name: string, text: string) {
    const url = URL.createObjectURL(
        new Blob([text], { type: 'application/json;charset=utf-8' })
    )
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = name
    document.body.append(anchor)
    anchor.click()
    anchor.remove()
    URL.revokeObjectURL(url)
}

export default function FleetTasksPage() {
    const { state, set } = useUrlState(LIST, {
        resetKeys: ['offset', 'opOffset'],
    })
    const tasksQuery = useFleetTasks({
        q: state.q,
        nodeId: state.nodeId,
        serviceId: state.serviceId,
        state: state.state,
        eventKind: state.eventKind === 'all' ? undefined : state.eventKind,
        limit: state.limit,
        offset: state.offset,
    })
    const provenanceQuery = useFleetServiceProvenance({
        serviceId: state.serviceId,
        action: state.action,
        limit: state.opLimit,
        offset: state.opOffset,
    })
    const taskRows = tasksQuery.data?.items ?? []
    const operationRows = provenanceQuery.data?.items ?? []
    const tasksFiltering =
        state.q.trim() !== '' ||
        state.nodeId !== '' ||
        state.serviceId !== '' ||
        state.state !== '' ||
        state.eventKind !== 'all'
    const provenanceFiltering = state.serviceId !== '' || state.action !== ''
    const refresh = () => {
        void tasksQuery.refetch()
        void provenanceQuery.refetch()
    }

    return (
        <PageFrame>
            <PageHeader
                title="Tasks & history"
                description="Persisted task state observations and service operation provenance from the fleet, newest first."
                actions={
                    <>
                        <Button
                            variant="secondary"
                            loading={
                                tasksQuery.isFetching ||
                                provenanceQuery.isFetching
                            }
                            onClick={refresh}
                        >
                            <RefreshCw aria-hidden />
                            Refresh
                        </Button>
                        <Button
                            variant="secondary"
                            iconStart={<Download aria-hidden />}
                            disabled={taskRows.length === 0}
                            onClick={() => {
                                download(
                                    `fleet-tasks-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.json`,
                                    JSON.stringify(taskRows, null, 2)
                                )
                            }}
                        >
                            Export tasks
                        </Button>
                        <Button
                            variant="secondary"
                            iconStart={<Download aria-hidden />}
                            disabled={operationRows.length === 0}
                            onClick={() => {
                                download(
                                    `service-operations-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.json`,
                                    JSON.stringify(operationRows, null, 2)
                                )
                            }}
                        >
                            Export operations
                        </Button>
                    </>
                }
            />
            <FleetTabs />

            <Panel
                title="Task history"
                meta={
                    tasksQuery.data === undefined ? undefined : (
                        <span>{tasksQuery.data.total} entries</span>
                    )
                }
                description="Task observations and state transitions, with the node record resolved from the engine inventory when available."
            >
                <DataTable
                    caption="Persisted task history, newest first"
                    rows={taskRows}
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
                            id: 'node',
                            header: 'Node',
                            cell: (item) => nodeHistoryLabel(item),
                        },
                        {
                            id: 'service',
                            header: 'Service',
                            cell: (item) =>
                                item.serviceName ?? item.serviceId ?? '—',
                        },
                        {
                            id: 'task',
                            header: 'Task',
                            cell: (item) => (
                                <span className="flex flex-wrap items-center gap-2">
                                    <MonoId
                                        value={item.taskId}
                                        short={12}
                                        label="task id"
                                    />
                                    <span className="text-muted-foreground text-xs">
                                        slot{' '}
                                        {item.slot === null
                                            ? '—'
                                            : String(item.slot)}
                                    </span>
                                </span>
                            ),
                        },
                        {
                            id: 'state',
                            header: 'State transition',
                            cell: (item) => (
                                <span className="font-mono text-xs">
                                    {taskStateTransition(item)}
                                </span>
                            ),
                        },
                        {
                            id: 'image',
                            header: 'Image',
                            hideBelow: 'lg',
                            cell: (item) =>
                                item.image === null ? (
                                    '—'
                                ) : (
                                    <span className="font-mono text-xs">
                                        {item.image}
                                    </span>
                                ),
                        },
                        {
                            id: 'desired',
                            header: 'Desired',
                            hideBelow: 'lg',
                            cell: (item) => item.desiredState ?? '—',
                        },
                        {
                            id: 'kind',
                            header: 'Event kind',
                            cell: (item) => (
                                <span className="flex flex-wrap items-center gap-1">
                                    <Badge>
                                        {taskEventKindLabel(item.eventKind)}
                                    </Badge>
                                    <Badge>
                                        {taskSourceLabel(item.source)}
                                    </Badge>
                                </span>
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
                    toolbar={
                        <div className="flex flex-wrap items-center gap-3">
                            <SearchInput
                                className="max-w-xs"
                                aria-label="Search task history"
                                placeholder="Search service, task, image or error"
                                value={state.q}
                                onValueChange={(q) => {
                                    set({ q })
                                }}
                                debounceMs={200}
                            />
                            <SearchInput
                                className="w-40"
                                aria-label="Filter by node id"
                                placeholder="Node id"
                                value={state.nodeId}
                                onValueChange={(nodeId) => {
                                    set({ nodeId })
                                }}
                                debounceMs={200}
                            />
                            <SearchInput
                                className="w-44"
                                aria-label="Filter by service id"
                                placeholder="Service id"
                                value={state.serviceId}
                                onValueChange={(serviceId) => {
                                    set({ serviceId })
                                }}
                                debounceMs={200}
                            />
                            <SearchInput
                                className="w-36"
                                aria-label="Filter by task state"
                                placeholder="State"
                                value={state.state}
                                onValueChange={(nextState) => {
                                    set({ state: nextState })
                                }}
                                debounceMs={200}
                            />
                            <SegmentedControl
                                aria-label="Task event kind"
                                size="sm"
                                value={state.eventKind}
                                onValueChange={(eventKind) => {
                                    set({
                                        eventKind:
                                            eventKind as (typeof EVENT_KINDS)[number],
                                    })
                                }}
                                options={[
                                    { value: 'all', label: 'All kinds' },
                                    { value: 'observed', label: 'Observed' },
                                    {
                                        value: 'state-change',
                                        label: 'State changes',
                                    },
                                ]}
                            />
                        </div>
                    }
                    empty={
                        tasksFiltering ? (
                            <EmptyState
                                title="No task history matches"
                                hint="Widen the filters or clear the search."
                                action={
                                    <Button
                                        variant="secondary"
                                        onClick={() => {
                                            set({
                                                q: '',
                                                nodeId: '',
                                                serviceId: '',
                                                state: '',
                                                eventKind: 'all',
                                                offset: 0,
                                            })
                                        }}
                                    >
                                        Clear task filters
                                    </Button>
                                }
                            />
                        ) : (
                            <EmptyState
                                title="No task history yet"
                                hint="The runtime records task observations and state transitions from the swarm task stream."
                            />
                        )
                    }
                    footer={
                        <Pagination
                            offset={state.offset}
                            limit={state.limit}
                            total={tasksQuery.data?.total ?? taskRows.length}
                            disabled={tasksQuery.isFetching}
                            onOffsetChange={(offset) => {
                                set({ offset })
                            }}
                            onLimitChange={(limit) => {
                                set({ limit, offset: 0 })
                            }}
                        />
                    }
                />
            </Panel>

            <Panel
                title="Service operations"
                meta={
                    provenanceQuery.data === undefined ? undefined : (
                        <span>{provenanceQuery.data.total} operations</span>
                    )
                }
                description="Operator and system operations applied to services, with actor, reason and detail."
            >
                <DataTable
                    caption="Persisted service operations, newest first"
                    rows={operationRows}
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
                            id: 'service',
                            header: 'Service',
                            cell: (operation) =>
                                operation.serviceName ?? operation.serviceId,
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
                            hideBelow: 'md',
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
                    toolbar={
                        <div className="flex flex-wrap items-center gap-3">
                            <SearchInput
                                className="w-44"
                                aria-label="Filter operations by service id"
                                placeholder="Service id"
                                value={state.serviceId}
                                onValueChange={(serviceId) => {
                                    set({ serviceId })
                                }}
                                debounceMs={200}
                            />
                            <SearchInput
                                className="w-44"
                                aria-label="Filter operations by action"
                                placeholder="Action (for example force-update)"
                                value={state.action}
                                onValueChange={(action) => {
                                    set({ action })
                                }}
                                debounceMs={200}
                            />
                        </div>
                    }
                    empty={
                        provenanceFiltering ? (
                            <EmptyState
                                title="No service operation matches"
                                hint="Widen the service or action filter."
                                action={
                                    <Button
                                        variant="secondary"
                                        onClick={() => {
                                            set({
                                                serviceId: '',
                                                action: '',
                                                opOffset: 0,
                                            })
                                        }}
                                    >
                                        Clear operation filters
                                    </Button>
                                }
                            />
                        ) : (
                            <EmptyState
                                title="No service operations yet"
                                hint="Operator and system operations on services are recorded here as they happen."
                            />
                        )
                    }
                    footer={
                        <Pagination
                            offset={state.opOffset}
                            limit={state.opLimit}
                            total={
                                provenanceQuery.data?.total ??
                                operationRows.length
                            }
                            disabled={provenanceQuery.isFetching}
                            onOffsetChange={(opOffset) => {
                                set({ opOffset })
                            }}
                            onLimitChange={(opLimit) => {
                                set({ opLimit, opOffset: 0 })
                            }}
                        />
                    }
                />
            </Panel>
        </PageFrame>
    )
}
