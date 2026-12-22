'use client'

import { RefreshCw } from 'lucide-react'
import { useParams } from 'next/navigation'
import { useState } from 'react'

import type { FleetNodeAction, FleetTask } from '@deployer/bff-contracts'
import {
    Badge,
    Breadcrumbs,
    Button,
    ConfirmDialog,
    DataTable,
    EmptyState,
    InlineAlert,
    KeyValueList,
    MonoId,
    NotChecked,
    PageFrame,
    PageHeader,
    Panel,
    ProgressBar,
    ReadError,
    SearchInput,
    SkeletonCard,
    Sparkline,
    StatusMark,
    Time,
    type SortState,
    type Tone,
} from '@deployer/ui/dashboard'

import { NodeFactsPanel } from '@/domains/fleet/components/node-facts-panel'
import { NodeTelemetryPanel } from '@/domains/fleet/components/node-telemetry-panel'
import { useDeleteAllocation, useFleetNode } from '@/domains/fleet/hooks'
import {
    formatCpu,
    formatMemoryMb,
    isLocalPresence,
    LOCAL_BADGE,
    NODE_ACTION_COPY,
    presenceMark,
    schedulingMark,
    toPercent,
} from '@/domains/fleet/models/labels'
import { NodeResourcesPanel } from '@/domains/insights/components/node-panels'
import { AppLink } from '@/lib/nav/app-link'
import { param } from '@/lib/url-state/search-params/search-params'
import { useUrlState } from '@/lib/url-state/use-search-param'
import { Fleet } from '@/routes'

import { NodeActionDialog } from '../../_components/node-action-dialog'

import { BudgetSheet, CeilingSheet, NodeSettingsSheet } from './_node-sheets'

const SOURCE_WORDS: Record<string, string> = {
    nodes: 'the node registry',
    engine: 'roles and scheduling from the engine',
    mesh: 'who is connected to the mesh',
    tasks: 'the tasks on this node',
    allocation: 'the budget committed here',
    metrics: 'the usage history',
}

const ACTION_ORDER: readonly FleetNodeAction[] = [
    'activate',
    'pause',
    'drain',
    'promote',
    'demote',
    'remove',
]

/** The engine's task states, said as words rather than enum names. */
const TASK_STATE: Record<string, { tone: Tone; word: string }> = {
    new: { tone: 'motion', word: 'New' },
    allocated: { tone: 'motion', word: 'Allocated' },
    pending: { tone: 'motion', word: 'Pending' },
    assigned: { tone: 'motion', word: 'Assigned' },
    accepted: { tone: 'motion', word: 'Accepted' },
    preparing: { tone: 'motion', word: 'Preparing' },
    ready: { tone: 'motion', word: 'Ready' },
    starting: { tone: 'motion', word: 'Starting' },
    running: { tone: 'live', word: 'Running' },
    complete: { tone: 'idle', word: 'Complete' },
    shutdown: { tone: 'idle', word: 'Shut down' },
    failed: { tone: 'fault', word: 'Failed' },
    rejected: { tone: 'fault', word: 'Rejected' },
    remove: { tone: 'motion', word: 'Removing' },
    orphaned: { tone: 'fault', word: 'Orphaned' },
}

function taskStateMark(state: string): { tone: Tone; word: string } {
    return (
        TASK_STATE[state] ?? {
            tone: 'idle',
            word: state === '' ? 'Unknown' : state,
        }
    )
}

const LIST = {
    q: param.string(),
    sort: param.sort(),
}

function sortTasks(
    rows: readonly FleetTask[],
    sort: SortState | null
): FleetTask[] {
    if (sort === null) return [...rows]
    const factor = sort.direction === 'asc' ? 1 : -1
    return [...rows].sort((a, b) => {
        if (sort.id === 'state') {
            return (
                taskStateMark(a.state).word.localeCompare(
                    taskStateMark(b.state).word
                ) * factor
            )
        }
        if (sort.id === 'updated') {
            // A task the engine has not stamped yet stays at the end, whichever direction.
            if (a.updatedAt === null) return b.updatedAt === null ? 0 : 1
            if (b.updatedAt === null) return -1
            return a.updatedAt.localeCompare(b.updatedAt) * factor
        }
        return 0
    })
}

type Sheet = 'ceiling' | 'budget' | 'settings' | 'removeBudget' | null

export default function FleetNodePage() {
    const params = useParams<{ nodeId: string }>()
    const nodeId = decodeURIComponent(params.nodeId)
    const { state: list, set: setList } = useUrlState(LIST)
    const query = useFleetNode(nodeId)
    const data = query.data
    const retry = () => void query.refetch()
    const [action, setAction] = useState<FleetNodeAction | null>(null)
    const [sheet, setSheet] = useState<Sheet>(null)
    const removeBudget = useDeleteAllocation()

    const crumbs = (
        <Breadcrumbs
            link={AppLink}
            items={[
                { label: 'Fleet', href: Fleet() },
                { label: data?.node?.name ?? 'Node' },
            ]}
        />
    )

    if (query.isPending) {
        return (
            <PageFrame>
                <PageHeader title="Node" breadcrumbs={crumbs} />
                <SkeletonCard lines={6} />
                <SkeletonCard lines={4} />
            </PageFrame>
        )
    }

    const readEverything =
        data?.notChecked.includes('nodes') && data.notChecked.includes('engine')
    if ((query.isError && !data) || readEverything) {
        return (
            <PageFrame>
                <PageHeader title="Node" breadcrumbs={crumbs} />
                <ReadError what="this node" onRetry={retry} />
            </PageFrame>
        )
    }

    if (data === undefined) {
        return (
            <PageFrame>
                <PageHeader title="Node" breadcrumbs={crumbs} />
                <ReadError what="this node" onRetry={retry} />
            </PageFrame>
        )
    }

    const node = data.node
    if (node === null) {
        if (data.notChecked.includes('nodes')) {
            return (
                <PageFrame>
                    <PageHeader title="Node" breadcrumbs={crumbs} />
                    <NotChecked
                        sources={['the node registry']}
                        onRetry={retry}
                    />
                    <div>
                        <Button asChild variant="secondary">
                            <AppLink href={Fleet()}>Back to the fleet</AppLink>
                        </Button>
                    </div>
                </PageFrame>
            )
        }
        return (
            <PageFrame>
                <PageHeader title="Node" breadcrumbs={crumbs} />
                <EmptyState
                    title="This node is not in the fleet"
                    hint="It may have been deleted. Go back to the fleet to see the nodes that are here."
                    action={
                        <Button asChild variant="secondary">
                            <AppLink href={Fleet()}>Back to the fleet</AppLink>
                        </Button>
                    }
                />
            </PageFrame>
        )
    }

    const presence = presenceMark(node.presence)
    const local = isLocalPresence(node.presence)
    const scheduling = schedulingMark(node.scheduling)
    const registered = node.serverUrl !== null
    const cpu = toPercent(node.cpuUsage)
    const memory = toPercent(node.memoryUsage)
    const cpuSeries = data.metrics.flatMap((point) =>
        point.cpuUsage === null ? [] : [point.cpuUsage * 100]
    )
    const memorySeries = data.metrics.flatMap((point) =>
        point.memoryUsage === null ? [] : [point.memoryUsage * 100]
    )
    const unreadWords = data.notChecked.map(
        (source) => SOURCE_WORDS[source] ?? source
    )
    const tasksUnread = data.notChecked.includes('tasks')
    const needle = list.q.trim().toLowerCase()
    const filteredTasks = data.tasks.filter(
        (task) =>
            needle === '' ||
            task.serviceName.toLowerCase().includes(needle) ||
            task.image.toLowerCase().includes(needle) ||
            task.state.toLowerCase().includes(needle) ||
            taskStateMark(task.state).word.toLowerCase().includes(needle)
    )
    const taskRows = sortTasks(filteredTasks, list.sort)

    return (
        <PageFrame>
            <PageHeader
                title={node.name}
                breadcrumbs={crumbs}
                meta={
                    <span className="flex flex-wrap items-center gap-3">
                        <span className="flex flex-wrap items-center gap-2">
                            <StatusMark {...presence} />
                            {local ? <Badge>{LOCAL_BADGE}</Badge> : null}
                        </span>
                        <StatusMark {...scheduling} />
                        {node.role === 'manager' ? (
                            <Badge>Manager</Badge>
                        ) : null}
                        {node.isMaster ? <Badge>Master</Badge> : null}
                        {node.isIngress ? <Badge>Ingress</Badge> : null}
                    </span>
                }
                actions={
                    <>
                        <Button
                            variant="secondary"
                            loading={query.isFetching}
                            onClick={retry}
                        >
                            <RefreshCw aria-hidden />
                            Refresh
                        </Button>
                        {node.swarmNodeId === null ? null : (
                            <Button
                                variant="secondary"
                                onClick={() => {
                                    setSheet('settings')
                                }}
                            >
                                Edit node settings
                            </Button>
                        )}
                    </>
                }
            />

            {unreadWords.length > 0 ? (
                <NotChecked sources={unreadWords} onRetry={retry} />
            ) : null}
            {node.revoked ? (
                <InlineAlert
                    tone="warn"
                    title="This node was removed from the registry"
                >
                    The record is kept for history. It no longer receives work.
                </InlineAlert>
            ) : null}

            <div className="grid items-start gap-6 xl:grid-cols-2">
                <Panel title="About this node" padded>
                    <KeyValueList
                        items={[
                            {
                                label: 'Node id',
                                value: <MonoId value={node.id} short={12} />,
                            },
                            {
                                label: 'Engine id',
                                value:
                                    node.swarmNodeId === null ? null : (
                                        <MonoId
                                            value={node.swarmNodeId}
                                            short={12}
                                        />
                                    ),
                            },
                            { label: 'Hostname', value: node.hostname },
                            {
                                label: 'Address',
                                value: node.serverUrl,
                                mono: true,
                            },
                            {
                                label: 'Scheduling lifecycle',
                                value: scheduling.word,
                            },
                            {
                                label: 'Platform role',
                                value: node.platformRole,
                            },
                            {
                                label: 'Agent version',
                                value: node.agentVersion,
                            },
                            {
                                label: 'Last seen',
                                value: <Time value={node.lastSeenAt} />,
                            },
                            {
                                label: 'Labels',
                                value:
                                    Object.keys(node.labels).length === 0
                                        ? 'None'
                                        : Object.entries(node.labels)
                                              .map(
                                                  ([key, value]) =>
                                                      `${key}=${value}`
                                              )
                                              .join(', '),
                            },
                        ]}
                    />
                </Panel>

                <Panel
                    title="Lifecycle"
                    description="Changes go to the swarm. Each one asks first."
                    padded
                >
                    {node.actions.length === 0 ? (
                        <p className="text-muted-foreground text-sm">
                            The engine inventory was not read, so no action is
                            offered. Refresh to try again.
                        </p>
                    ) : (
                        <ul className="divide-border divide-y">
                            {ACTION_ORDER.flatMap((name) => {
                                const entry = node.actions.find(
                                    (item) => item.action === name
                                )
                                return entry === undefined ? [] : [entry]
                            }).map((entry) => (
                                <li
                                    key={entry.action}
                                    className="flex flex-wrap items-center justify-between gap-3 py-2"
                                >
                                    <span className="min-w-0 flex-1 text-sm">
                                        {entry.allowed ? (
                                            NODE_ACTION_COPY[entry.action]
                                                .button
                                        ) : (
                                            <>
                                                <span className="font-medium">
                                                    {
                                                        NODE_ACTION_COPY[
                                                            entry.action
                                                        ].button
                                                    }
                                                </span>
                                                <span className="text-muted-foreground block">
                                                    {entry.reason}
                                                </span>
                                            </>
                                        )}
                                    </span>
                                    <Button
                                        size="sm"
                                        variant={
                                            NODE_ACTION_COPY[entry.action]
                                                .destructive
                                                ? 'danger'
                                                : 'secondary'
                                        }
                                        disabled={!entry.allowed}
                                        onClick={() => {
                                            setAction(entry.action)
                                        }}
                                    >
                                        {NODE_ACTION_COPY[entry.action].button}
                                    </Button>
                                </li>
                            ))}
                        </ul>
                    )}
                </Panel>
            </div>

            <div className="grid items-start gap-6 xl:grid-cols-2">
                <Panel
                    title="Capacity"
                    description="The ceiling is what this node may commit. The budget is what services have been given."
                    padded
                    actions={
                        registered ? (
                            <Button
                                size="sm"
                                variant="secondary"
                                onClick={() => {
                                    setSheet('ceiling')
                                }}
                            >
                                Set ceiling
                            </Button>
                        ) : undefined
                    }
                >
                    {registered ? (
                        <div className="space-y-4">
                            <KeyValueList
                                items={[
                                    {
                                        label: 'CPU ceiling',
                                        value: formatCpu(
                                            node.ceilingCpuMillicores
                                        ),
                                    },
                                    {
                                        label: 'Memory ceiling',
                                        value: formatMemoryMb(
                                            node.ceilingMemoryMb
                                        ),
                                    },
                                    {
                                        label: 'CPU committed',
                                        value: formatCpu(
                                            node.committedCpuMillicores
                                        ),
                                    },
                                    {
                                        label: 'Memory committed',
                                        value: formatMemoryMb(
                                            node.committedMemoryMb
                                        ),
                                    },
                                    {
                                        label: 'Services',
                                        value:
                                            node.committedServices === null
                                                ? null
                                                : String(
                                                      node.committedServices
                                                  ),
                                    },
                                ]}
                            />
                            {node.ceilingCpuMillicores !== null &&
                            node.committedCpuMillicores !== null &&
                            node.ceilingCpuMillicores > 0 ? (
                                <ProgressBar
                                    label="CPU committed against the ceiling"
                                    value={Math.round(
                                        (node.committedCpuMillicores /
                                            node.ceilingCpuMillicores) *
                                            100
                                    )}
                                    tone={
                                        node.committedCpuMillicores >
                                        node.ceilingCpuMillicores
                                            ? 'fault'
                                            : 'idle'
                                    }
                                    showValue
                                />
                            ) : null}
                            <div className="border-border space-y-2 border-t pt-4">
                                <p className="text-sm font-medium">Budget</p>
                                {data.notChecked.includes(
                                    'allocation'
                                ) ? null : data.allocation === null ? (
                                    <p className="text-muted-foreground text-sm">
                                        No budget is set on this node, so
                                        services cannot be placed here by
                                        capacity.
                                    </p>
                                ) : (
                                    <KeyValueList
                                        items={[
                                            {
                                                label: 'Mode',
                                                value: data.allocation.mode.replace(
                                                    '_',
                                                    ' '
                                                ),
                                            },
                                            {
                                                label: 'CPU',
                                                value: formatCpu(
                                                    data.allocation
                                                        .cpuMillicores
                                                ),
                                            },
                                            {
                                                label: 'Memory',
                                                value: formatMemoryMb(
                                                    data.allocation.memoryMb
                                                ),
                                            },
                                            {
                                                label: 'Most services',
                                                value:
                                                    data.allocation
                                                        .maxServices === null
                                                        ? 'No limit'
                                                        : String(
                                                              data.allocation
                                                                  .maxServices
                                                          ),
                                            },
                                            {
                                                label: 'State',
                                                value: data.allocation.isEnabled
                                                    ? 'Enabled'
                                                    : 'Disabled',
                                            },
                                        ]}
                                    />
                                )}
                                {data.notChecked.includes(
                                    'allocation'
                                ) ? null : (
                                    <div className="flex flex-wrap gap-2">
                                        <Button
                                            size="sm"
                                            variant="secondary"
                                            onClick={() => {
                                                setSheet('budget')
                                            }}
                                        >
                                            {data.allocation === null
                                                ? 'Set budget'
                                                : 'Edit budget'}
                                        </Button>
                                        {data.allocation === null ? null : (
                                            <Button
                                                size="sm"
                                                variant="danger"
                                                onClick={() => {
                                                    setSheet('removeBudget')
                                                }}
                                            >
                                                Remove budget
                                            </Button>
                                        )}
                                    </div>
                                )}
                            </div>
                        </div>
                    ) : (
                        <p className="text-muted-foreground text-sm">
                            This node is in the swarm but not in the registry,
                            so it has no ceiling or budget to show.
                        </p>
                    )}
                </Panel>

                <Panel
                    title="Usage"
                    description="CPU and memory as a share of the node, last hour."
                    padded
                >
                    {registered ? (
                        <div className="space-y-4">
                            <KeyValueList
                                items={[
                                    {
                                        label: 'CPU now',
                                        value:
                                            cpu === null
                                                ? 'No sample'
                                                : `${String(cpu)}%`,
                                    },
                                    {
                                        label: 'Memory now',
                                        value:
                                            memory === null
                                                ? 'No sample'
                                                : `${String(memory)}%`,
                                    },
                                    {
                                        label: 'Running containers',
                                        value:
                                            node.runningContainers === null
                                                ? null
                                                : String(
                                                      node.runningContainers
                                                  ),
                                    },
                                ]}
                            />
                            {data.notChecked.includes(
                                'metrics'
                            ) ? null : cpuSeries.length === 0 ? (
                                <p className="text-muted-foreground text-sm">
                                    This node has recorded no usage in the last
                                    hour.
                                </p>
                            ) : (
                                <div className="space-y-2">
                                    <Sparkline
                                        values={cpuSeries}
                                        label={`CPU, last hour, ${String(cpuSeries.length)} samples`}
                                        area
                                    />
                                    <Sparkline
                                        values={memorySeries}
                                        label={`Memory, last hour, ${String(memorySeries.length)} samples`}
                                        area
                                    />
                                </div>
                            )}
                        </div>
                    ) : (
                        <p className="text-muted-foreground text-sm">
                            Usage is sampled for registered nodes only.
                        </p>
                    )}
                </Panel>
            </div>

            <div className="grid items-start gap-6 xl:grid-cols-2">
                {registered &&
                data.hardware != null &&
                data.capacity != null ? (
                    <NodeFactsPanel
                        labels={node.labels}
                        hardware={data.hardware}
                        capacity={data.capacity}
                    />
                ) : null}
                <NodeTelemetryPanel nodeId={nodeId} />
            </div>

            {registered ? (
                <NodeResourcesPanel node={node} detail={data} />
            ) : null}

            <DataTable<FleetTask>
                caption="Tasks on this node"
                rows={taskRows}
                getRowId={(task) => task.id}
                columns={[
                    {
                        id: 'service',
                        header: 'Service',
                        primary: true,
                        cell: (task) => task.serviceName,
                    },
                    {
                        id: 'state',
                        header: 'State',
                        sortable: true,
                        cell: (task) => {
                            const mark = taskStateMark(task.state)
                            return (
                                <StatusMark
                                    tone={
                                        task.error !== null
                                            ? 'fault'
                                            : mark.tone
                                    }
                                    word={mark.word}
                                />
                            )
                        },
                    },
                    {
                        id: 'image',
                        header: 'Image',
                        hideBelow: 'md',
                        cell: (task) => (
                            <span className="font-mono text-xs">
                                {task.image}
                            </span>
                        ),
                    },
                    {
                        id: 'slot',
                        header: 'Slot',
                        align: 'end',
                        hideBelow: 'sm',
                        cell: (task) =>
                            task.slot === null ? '—' : String(task.slot),
                    },
                    {
                        id: 'updated',
                        header: 'Updated',
                        align: 'end',
                        sortable: true,
                        cell: (task) => <Time value={task.updatedAt} />,
                    },
                ]}
                sort={list.sort}
                onSortChange={(sort) => {
                    setList({ sort })
                }}
                toolbar={
                    <div className="flex flex-wrap items-center gap-3">
                        <SearchInput
                            className="max-w-xs"
                            aria-label="Search tasks"
                            placeholder="Search service, image or state"
                            value={list.q}
                            onValueChange={(q) => {
                                setList({ q })
                            }}
                            debounceMs={250}
                        />
                    </div>
                }
                notChecked={
                    tasksUnread ? (
                        <NotChecked
                            sources={['the tasks on this node']}
                            onRetry={retry}
                        />
                    ) : undefined
                }
                empty={
                    needle === '' || data.tasks.length === 0 ? (
                        <EmptyState
                            title="No task runs here"
                            hint="Services scheduled on this node appear here with their state."
                        />
                    ) : (
                        <EmptyState
                            title="No task matches"
                            hint="Search the service name, image or state, or clear the search to see every task."
                            action={
                                <Button
                                    variant="secondary"
                                    onClick={() => {
                                        setList({ q: '' })
                                    }}
                                >
                                    Clear search
                                </Button>
                            }
                        />
                    )
                }
                footer={
                    needle === '' || data.tasks.length === 0 ? undefined : (
                        <p className="text-muted-foreground px-4 py-3 text-sm">
                            Showing {taskRows.length} of {data.tasks.length}{' '}
                            tasks.
                        </p>
                    )
                }
            />

            {action ? (
                <NodeActionDialog
                    key={action}
                    node={node}
                    action={action}
                    movingTasks={data.movingTasks}
                    onClose={() => {
                        setAction(null)
                    }}
                />
            ) : null}
            {sheet === 'ceiling' ? (
                <CeilingSheet
                    node={node}
                    onClose={() => {
                        setSheet(null)
                    }}
                />
            ) : null}
            {sheet === 'budget' ? (
                <BudgetSheet
                    node={node}
                    allocation={data.allocation}
                    onClose={() => {
                        setSheet(null)
                    }}
                />
            ) : null}
            {sheet === 'settings' ? (
                <NodeSettingsSheet
                    node={node}
                    onClose={() => {
                        setSheet(null)
                    }}
                />
            ) : null}
            <ConfirmDialog
                open={sheet === 'removeBudget'}
                onOpenChange={(open) => {
                    if (!open) setSheet(null)
                }}
                title={`Remove the budget on ${node.name}?`}
                consequence="Services can no longer be placed on this node by capacity until you set a new budget."
                confirmLabel="Remove budget"
                destructive
                pending={removeBudget.pending}
                onConfirm={() => removeBudget.mutateAsync(node.id)}
            />
        </PageFrame>
    )
}
