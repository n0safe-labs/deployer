'use client'

import { RefreshCw } from 'lucide-react'
import { useState } from 'react'

import type {
    FleetContainer,
    FleetContainerAction,
} from '@deployer/bff-contracts'
import {
    Badge,
    Button,
    ConfirmDialog,
    DataTable,
    EmptyState,
    LogViewer,
    NotChecked,
    PageFrame,
    PageHeader,
    Pagination,
    Panel,
    ReadError,
    SearchInput,
    SegmentedControl,
    Select,
    StatusMark,
    Time,
    type ActionMenuItem,
} from '@deployer/ui/dashboard'

import {
    useContainerAction,
    useFleetContainerLogs,
    useFleetContainers,
    useFleetOverview,
} from '@/domains/fleet/hooks'
import {
    CONTAINER_ACTION_COPY,
    containerMark,
} from '@/domains/fleet/models/labels'
import { AppLink } from '@/lib/nav/app-link'
import { param } from '@/lib/url-state/search-params/search-params'
import { useUrlState } from '@/lib/url-state/use-search-param'
import { FleetContainersContainerId } from '@/routes'

import { FleetTabs } from '../_components/fleet-tabs'

const STATUSES = [
    'all',
    'running',
    'exited',
    'paused',
    'restarting',
    'created',
    'dead',
] as const
const STATUS_LABEL: Record<(typeof STATUSES)[number], string> = {
    all: 'All',
    running: 'Running',
    exited: 'Exited',
    paused: 'Paused',
    restarting: 'Restarting',
    created: 'Created',
    dead: 'Dead',
}

const LIST = {
    q: param.string(),
    status: param.oneOf(STATUSES, 'all'),
    nodeId: param.string(),
    sort: param.sort({ id: 'updatedAt', direction: 'desc' }),
    offset: param.int(0, { min: 0 }),
    limit: param.int(50, { min: 1, max: 200 }),
}

function ContainerActionDialog({
    container,
    action,
    onClose,
}: {
    container: FleetContainer
    action: FleetContainerAction
    onClose: () => void
}) {
    const copy = CONTAINER_ACTION_COPY[action]
    const run = useContainerAction(action)
    return (
        <ConfirmDialog
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            title={`${copy.button} (${container.name})?`}
            consequence={
                action === 'remove'
                    ? 'The container is deleted from this node’s engine. Its volumes are kept.'
                    : action === 'kill'
                      ? 'The container’s main process is stopped immediately, without a clean shutdown.'
                      : container.managed
                        ? 'This container belongs to a deployment. The platform may start it again.'
                        : 'This container was not deployed by the platform, so nothing will bring it back.'
            }
            confirmLabel={copy.button}
            destructive={copy.destructive}
            pending={run.pending}
            onConfirm={() => run.mutateAsync(container.id)}
        />
    )
}

function ContainerLogs({
    container,
    onClose,
}: {
    container: { id: string; name: string }
    onClose: () => void
}) {
    const logs = useFleetContainerLogs(container.id, 500)
    const data = logs.data
    const unread = (logs.isError && !data) || data?.notChecked.includes('logs')
    return (
        <Panel
            title={`Logs for ${container.name}`}
            meta={
                data && !unread
                    ? `${String(data.lines.length)} lines`
                    : undefined
            }
            actions={
                <>
                    <Button
                        size="sm"
                        variant="secondary"
                        loading={logs.isFetching}
                        onClick={() => void logs.refetch()}
                    >
                        <RefreshCw aria-hidden />
                        Refresh
                    </Button>
                    <Button size="sm" variant="secondary" onClick={onClose}>
                        Close logs
                    </Button>
                </>
            }
        >
            {unread ? (
                <ReadError
                    what="the container logs"
                    onRetry={() => void logs.refetch()}
                />
            ) : (
                <LogViewer
                    label={`Logs for ${container.name}`}
                    lines={(data?.lines ?? []).map((line) => ({
                        id: line.id,
                        text: line.text,
                        at: line.at,
                        level: line.level,
                    }))}
                    lineNumbers
                    emptyLabel={
                        logs.isPending
                            ? 'Reading the logs'
                            : 'This container has written no logs.'
                    }
                    className="rounded-none border-0"
                />
            )}
        </Panel>
    )
}

export default function FleetContainersPage() {
    const { state, set, reset } = useUrlState(LIST, { resetKeys: ['offset'] })
    const overview = useFleetOverview()
    const nodeOptions = [
        { value: '', label: 'All nodes' },
        ...(overview.data?.nodes ?? []).map((node) => ({
            value: node.id,
            label: node.name,
        })),
        ...(state.nodeId !== '' &&
        !(overview.data?.nodes ?? []).some((node) => node.id === state.nodeId)
            ? [{ value: state.nodeId, label: state.nodeId }]
            : []),
    ]
    const query = useFleetContainers({
        q: state.q,
        status: state.status === 'all' ? '' : state.status,
        nodeId: state.nodeId,
        sort: state.sort?.id ?? 'updatedAt',
        direction: state.sort?.direction ?? 'desc',
        limit: state.limit,
        offset: state.offset,
    })
    const data = query.data
    const retry = () => void query.refetch()
    const [pending, setPending] = useState<{
        container: FleetContainer
        action: FleetContainerAction
    } | null>(null)
    // Which container's logs are open is a view detail, not a filter: it stays out of the URL so
    // opening it does not send the list back to page 1.
    const [logTarget, setLogTarget] = useState<{
        id: string
        name: string
    } | null>(null)

    const rowActions = (container: FleetContainer): ActionMenuItem[] => [
        {
            label: 'Open details',
            href: FleetContainersContainerId({
                containerId: container.id,
            }),
        },
        {
            label: 'View logs',
            onSelect: () => {
                setLogTarget({ id: container.id, name: container.name })
            },
        },
        ...container.actions.map((action) => ({
            label: CONTAINER_ACTION_COPY[action].button,
            onSelect: () => {
                setPending({ container, action })
            },
            tone: CONTAINER_ACTION_COPY[action].destructive
                ? ('danger' as const)
                : ('default' as const),
            separatorBefore: action === 'kill' || action === 'remove',
        })),
    ]

    return (
        <PageFrame>
            <PageHeader
                title="Containers"
                description="The containers on this node’s Docker engine, including ones the platform did not deploy."
                actions={
                    <Button
                        variant="secondary"
                        loading={query.isFetching}
                        onClick={retry}
                    >
                        <RefreshCw aria-hidden />
                        Refresh
                    </Button>
                }
            />
            <FleetTabs />
            <DataTable
                caption="Containers on this node"
                rows={data?.items ?? []}
                getRowId={(container) => container.id}
                columns={[
                    {
                        id: 'name',
                        header: 'Container',
                        primary: true,
                        sortable: true,
                        cell: (container) => (
                            <span className="flex flex-wrap items-center gap-2">
                                <AppLink
                                    href={FleetContainersContainerId({
                                        containerId: container.id,
                                    })}
                                    className="hover:underline"
                                >
                                    {container.name}
                                </AppLink>
                                {container.managed ? null : (
                                    <Badge>Not deployed here</Badge>
                                )}
                            </span>
                        ),
                    },
                    {
                        id: 'node',
                        header: 'Node',
                        hideBelow: 'md',
                        cell: (container) =>
                            container.nodeName ??
                            container.nodeId ??
                            'Not recorded',
                    },
                    {
                        id: 'status',
                        header: 'Status',
                        sortable: true,
                        cell: (container) => (
                            <StatusMark
                                {...containerMark(
                                    container.status,
                                    container.health
                                )}
                            />
                        ),
                    },
                    {
                        id: 'image',
                        header: 'Image',
                        hideBelow: 'lg',
                        cell: (container) => (
                            <span className="font-mono text-xs">
                                {container.image ?? '—'}
                            </span>
                        ),
                    },
                    {
                        id: 'ports',
                        header: 'Ports',
                        hideBelow: 'md',
                        cell: (container) =>
                            container.ports.length === 0
                                ? '—'
                                : container.ports.join(', '),
                    },
                    {
                        id: 'cpu',
                        header: 'CPU',
                        align: 'end',
                        hideBelow: 'md',
                        cell: (container) =>
                            container.cpuPercent === null
                                ? 'No sample'
                                : `${container.cpuPercent.toFixed(1)}%`,
                    },
                    {
                        id: 'restarts',
                        header: 'Restarts',
                        align: 'end',
                        hideBelow: 'lg',
                        cell: (container) => String(container.restartCount),
                    },
                    {
                        id: 'updatedAt',
                        header: 'Created',
                        align: 'end',
                        sortable: true,
                        hideBelow: 'sm',
                        cell: (container) => (
                            <Time value={container.createdAt} />
                        ),
                    },
                ]}
                sort={state.sort}
                onSortChange={(sort) => {
                    set({ sort })
                }}
                toolbar={
                    <div className="flex flex-wrap items-center gap-3">
                        <SearchInput
                            className="max-w-xs"
                            aria-label="Search containers"
                            placeholder="Search by name"
                            value={state.q}
                            onValueChange={(q) => {
                                set({ q })
                            }}
                            debounceMs={250}
                        />
                        <Select
                            value={state.nodeId}
                            onValueChange={(nodeId) => {
                                set({ nodeId })
                            }}
                            options={nodeOptions}
                        />
                        <SegmentedControl
                            aria-label="Status"
                            value={state.status}
                            onValueChange={(status) => {
                                set({
                                    status: status as (typeof STATUSES)[number],
                                })
                            }}
                            options={STATUSES.map((status) => ({
                                value: status,
                                label: STATUS_LABEL[status],
                            }))}
                        />
                    </div>
                }
                loading={query.isPending}
                error={
                    query.isError && !data ? (
                        <ReadError what="the containers" onRetry={retry} />
                    ) : undefined
                }
                notChecked={
                    data?.notChecked.includes('containers') ? (
                        <NotChecked
                            sources={['the containers on this node']}
                            onRetry={retry}
                        />
                    ) : undefined
                }
                empty={
                    <EmptyState
                        title="No container matches"
                        hint="Containers appear here once a release starts one, or when something runs on this node’s engine."
                        action={
                            <Button variant="secondary" onClick={reset}>
                                Clear filters
                            </Button>
                        }
                    />
                }
                rowActions={rowActions}
                rowActionsLabel={(container) => `Actions for ${container.name}`}
                link={AppLink}
                footer={
                    <Pagination
                        offset={state.offset}
                        limit={state.limit}
                        {...(data?.total == null
                            ? { count: data?.items.length ?? 0 }
                            : { total: data.total })}
                        disabled={query.isFetching}
                        onOffsetChange={(offset) => {
                            set({ offset })
                        }}
                        onLimitChange={(limit) => {
                            set({ limit, offset: 0 })
                        }}
                    />
                }
            />

            {logTarget ? (
                <ContainerLogs
                    container={logTarget}
                    onClose={() => {
                        setLogTarget(null)
                    }}
                />
            ) : null}

            {pending ? (
                <ContainerActionDialog
                    key={`${pending.container.id}:${pending.action}`}
                    container={pending.container}
                    action={pending.action}
                    onClose={() => {
                        setPending(null)
                    }}
                />
            ) : null}
        </PageFrame>
    )
}
