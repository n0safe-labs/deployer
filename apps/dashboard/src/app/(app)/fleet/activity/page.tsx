'use client'

import type { FleetActivityItem } from '@deployer/bff-contracts'
import {
    Badge,
    Button,
    DataTable,
    EmptyState,
    NotChecked,
    PageFrame,
    PageHeader,
    Pagination,
    ReadError,
    SegmentedControl,
    StatusMark,
    Time,
} from '@deployer/ui/dashboard'

import { useFleetActivity } from '@/domains/fleet/hooks'
import { param } from '@/lib/url-state'
import { useUrlState } from '@/lib/use-url-state'

import { FleetTabs } from '../_components/fleet-tabs'

const STATUSES = [
    'all',
    'error',
    'running',
    'completed',
    'queued',
    'info',
] as const
const STATUS_LABEL: Record<(typeof STATUSES)[number], string> = {
    all: 'All',
    error: 'Errors',
    running: 'Running',
    completed: 'Completed',
    queued: 'Queued',
    info: 'Info',
}
const SOURCES = ['all', 'container', 'image', 'volume', 'network'] as const

const LIST = {
    status: param.oneOf(STATUSES, 'all'),
    source: param.oneOf(SOURCES, 'all'),
    offset: param.int(0, { min: 0 }),
    limit: param.int(100, { min: 1, max: 200 }),
}

function entryMark(entry: FleetActivityItem): {
    tone: 'live' | 'motion' | 'fault' | 'idle'
    word: string
} {
    if (entry.status === 'error' || entry.severity === 'error')
        return { tone: 'fault', word: 'Error' }
    switch (entry.status) {
        case 'running':
            return { tone: 'motion', word: 'Running' }
        case 'queued':
            return { tone: 'motion', word: 'Queued' }
        case 'completed':
            return { tone: 'live', word: 'Completed' }
        default:
            return {
                tone: 'idle',
                word: entry.severity === 'warning' ? 'Warning' : 'Info',
            }
    }
}

export default function FleetActivityPage() {
    const { state, set, reset } = useUrlState(LIST, { resetKeys: ['offset'] })
    const query = useFleetActivity({
        status: state.status === 'all' ? '' : state.status,
        source: state.source === 'all' ? '' : state.source,
        limit: state.limit,
        offset: state.offset,
    })
    const data = query.data
    const retry = () => void query.refetch()

    return (
        <PageFrame>
            <PageHeader
                title="Activity"
                description="What this node’s Docker engine did lately: containers started, images pulled, scans run."
            />
            <FleetTabs />
            <DataTable
                caption="Engine activity on this node"
                rows={data?.items ?? []}
                getRowId={(entry) => entry.id}
                columns={[
                    {
                        id: 'when',
                        header: 'When',
                        primary: true,
                        cell: (entry) => <Time value={entry.occurredAt} />,
                    },
                    {
                        id: 'status',
                        header: 'Status',
                        cell: (entry) => <StatusMark {...entryMark(entry)} />,
                    },
                    {
                        id: 'what',
                        header: 'What happened',
                        cell: (entry) => (
                            <span className="space-y-0.5">
                                <span className="block">
                                    <span className="font-medium">
                                        {entry.action}
                                    </span>{' '}
                                    {entry.subject ? (
                                        <span className="font-mono text-xs">
                                            {entry.subject}
                                        </span>
                                    ) : null}
                                </span>
                                {entry.message ? (
                                    <span className="text-muted-foreground block text-sm">
                                        {entry.message}
                                    </span>
                                ) : null}
                            </span>
                        ),
                    },
                    {
                        id: 'source',
                        header: 'Source',
                        hideBelow: 'sm',
                        cell: (entry) => (
                            <Badge>
                                {entry.category === 'image-scanning'
                                    ? 'Image scan'
                                    : entry.source}
                            </Badge>
                        ),
                    },
                ]}
                toolbar={
                    <div className="flex flex-wrap items-center gap-3">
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
                        <SegmentedControl
                            aria-label="Source"
                            value={state.source}
                            onValueChange={(source) => {
                                set({
                                    source: source as (typeof SOURCES)[number],
                                })
                            }}
                            options={[
                                { value: 'all', label: 'Any source' },
                                { value: 'container', label: 'Containers' },
                                { value: 'image', label: 'Images' },
                                { value: 'volume', label: 'Volumes' },
                                { value: 'network', label: 'Networks' },
                            ]}
                        />
                    </div>
                }
                loading={query.isPending}
                error={
                    query.isError && !data ? (
                        <ReadError what="the engine activity" onRetry={retry} />
                    ) : undefined
                }
                notChecked={
                    data?.notChecked.includes('activity') ? (
                        <NotChecked
                            sources={['the engine activity']}
                            onRetry={retry}
                        />
                    ) : undefined
                }
                empty={
                    <EmptyState
                        title="No activity matches"
                        hint="Engine events are recorded here as they happen. Clear the filters to see everything."
                        action={
                            <Button variant="secondary" onClick={reset}>
                                Clear filters
                            </Button>
                        }
                    />
                }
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
        </PageFrame>
    )
}
