'use client'

import { Plus, RefreshCw } from 'lucide-react'
import { useState } from 'react'

import type { LogDrain, LogDrainDelivery } from '@deployer/bff-contracts'
import {
    Button,
    ConfirmDialog,
    DataTable,
    EmptyState,
    Num,
    PageFrame,
    PageHeader,
    Panel,
    ReadError,
    Select,
    StatusMark,
    Switch,
    Time,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

import {
    useDeleteLogDrain,
    useLogDrainDeliveries,
    useLogDrains,
    useTestLogDrain,
    useToggleLogDrain,
} from '@/domains/log-drains/hooks'
import {
    DELIVERY_STATUS,
    filterSummary,
    hostOfUrl,
    kindLabel,
} from '@/domains/log-drains/model'

import { LogDrainSheet } from './_components/log-drain-sheet'

const ALL_DRAINS = '__all__'

export default function LogDrainsPage() {
    const query = useLogDrains()
    const [drainFilter, setDrainFilter] = useState(ALL_DRAINS)
    const deliveries = useLogDrainDeliveries({
        ...(drainFilter === ALL_DRAINS ? {} : { drainId: drainFilter }),
    })
    const test = useTestLogDrain()
    const toggle = useToggleLogDrain()
    const remove = useDeleteLogDrain()
    const [sheet, setSheet] = useState<LogDrain | null | undefined>(undefined)
    const [doomed, setDoomed] = useState<LogDrain | null>(null)

    const drains = query.data?.drains ?? []
    const byId = new Map(drains.map((drain) => [drain.id, drain]))
    const deliveryRows = deliveries.data?.deliveries ?? []

    const columns: DataTableColumn<LogDrain>[] = [
        {
            id: 'name',
            header: 'Drain',
            primary: true,
            cell: (drain) => (
                <span className="flex flex-col gap-0.5">
                    <span className="font-medium">{drain.name}</span>
                    <span className="text-muted-foreground text-xs">
                        {kindLabel(drain.kind)} ·{' '}
                        <span className="font-mono">
                            {hostOfUrl(drain.url)}
                        </span>
                    </span>
                </span>
            ),
        },
        {
            id: 'enabled',
            header: 'Enabled',
            cell: (drain) => (
                <Switch
                    checked={drain.enabled}
                    disabled={toggle.isPending}
                    onCheckedChange={(enabled) => {
                        toggle.mutate({ id: drain.id, enabled })
                    }}
                    aria-label={
                        drain.enabled
                            ? `Disable ${drain.name}`
                            : `Enable ${drain.name}`
                    }
                />
            ),
        },
        {
            id: 'filters',
            header: 'Filters',
            hideBelow: 'lg',
            cell: (drain) => (
                <span className="text-muted-foreground text-sm">
                    {filterSummary(drain.filters)}
                </span>
            ),
        },
        {
            id: 'last',
            header: 'Last delivery',
            cell: (drain) =>
                drain.lastDelivery === null ? (
                    <span className="text-muted-foreground text-sm">
                        No recent delivery
                    </span>
                ) : (
                    <span className="flex flex-col gap-0.5">
                        <StatusMark
                            {...DELIVERY_STATUS[drain.lastDelivery.status]}
                        />
                        <span className="text-muted-foreground text-xs">
                            <Time value={drain.lastDelivery.createdAt} />
                            {drain.lastDelivery.statusCode === null
                                ? ''
                                : ` · HTTP ${String(
                                      drain.lastDelivery.statusCode
                                  )}`}
                        </span>
                    </span>
                ),
        },
        {
            id: 'queue',
            header: 'Batch',
            align: 'end',
            hideBelow: 'md',
            cell: (drain) => (
                <span className="text-muted-foreground text-sm">
                    {drain.batchSize} lines /{' '}
                    {Math.round(drain.flushIntervalMs / 1000)}s
                </span>
            ),
        },
    ]

    const deliveryColumns: DataTableColumn<LogDrainDelivery>[] = [
        {
            id: 'drain',
            header: 'Drain',
            primary: true,
            cell: (delivery) =>
                byId.get(delivery.drainId)?.name ?? 'Deleted drain',
        },
        {
            id: 'status',
            header: 'Result',
            cell: (delivery) => (
                <StatusMark {...DELIVERY_STATUS[delivery.status]} />
            ),
        },
        {
            id: 'batch',
            header: 'Lines',
            align: 'end',
            cell: (delivery) => <Num value={delivery.batchSize} />,
        },
        {
            id: 'attempts',
            header: 'Attempts',
            align: 'end',
            cell: (delivery) => <Num value={delivery.attempts} />,
        },
        {
            id: 'http',
            header: 'HTTP',
            align: 'end',
            hideBelow: 'md',
            cell: (delivery) =>
                delivery.statusCode === null ? (
                    <span className="text-muted-foreground">No answer</span>
                ) : (
                    <Num value={delivery.statusCode} />
                ),
        },
        {
            id: 'error',
            header: 'Detail',
            hideBelow: 'lg',
            cell: (delivery) =>
                delivery.error === null ? (
                    <span className="text-muted-foreground">—</span>
                ) : (
                    <span
                        className="block max-w-80 truncate"
                        title={delivery.error}
                    >
                        {delivery.error}
                    </span>
                ),
        },
        {
            id: 'when',
            header: 'When',
            align: 'end',
            cell: (delivery) => <Time value={delivery.createdAt} />,
        },
    ]

    return (
        <PageFrame>
            <PageHeader
                title="Log drains"
                description="Copy deployment and service logs to an HTTP webhook, a Loki instance or an OTLP collector. The local log is always the record."
                actions={
                    <>
                        <Button
                            variant="secondary"
                            loading={query.isFetching}
                            onClick={() => {
                                void query.refetch()
                                void deliveries.refetch()
                            }}
                        >
                            <RefreshCw aria-hidden />
                            Refresh
                        </Button>
                        <Button
                            variant="primary"
                            onClick={() => {
                                setSheet(null)
                            }}
                        >
                            <Plus aria-hidden />
                            Add drain
                        </Button>
                    </>
                }
            />

            {query.data === undefined ? null : (
                <Panel
                    title="Queue"
                    description="The bounded in-process buffer. A drain outage never stops local logging; lines left unsent when the buffer is full are counted as dropped."
                >
                    <div className="text-muted-foreground flex flex-wrap gap-x-6 gap-y-1 px-4 text-sm">
                        <span>
                            <span className="text-foreground font-medium">
                                {query.data.queue.depth}
                            </span>{' '}
                            waiting · capacity {query.data.queue.capacity}
                        </span>
                        <span>
                            <span className="text-foreground font-medium">
                                {query.data.queue.dropped}
                            </span>{' '}
                            dropped since start
                        </span>
                    </div>
                </Panel>
            )}

            <Panel
                title="Destinations"
                description="Each enabled drain matches the saved filters and batches its own lines. Disabling one stops new sends without deleting its history."
            >
                <DataTable<LogDrain>
                    caption="Log drain destinations"
                    rows={drains}
                    getRowId={(drain) => drain.id}
                    columns={columns}
                    loading={query.isPending}
                    error={
                        query.isError && !query.data ? (
                            <ReadError
                                what="the log drains"
                                onRetry={() => void query.refetch()}
                            />
                        ) : undefined
                    }
                    empty={
                        <EmptyState
                            title="No log drain yet"
                            hint="Add an HTTP webhook, a Loki push URL or an OTLP/HTTP logs endpoint."
                            action={
                                <Button
                                    variant="primary"
                                    onClick={() => {
                                        setSheet(null)
                                    }}
                                >
                                    Add drain
                                </Button>
                            }
                        />
                    }
                    rowActions={(drain) => [
                        {
                            label: test.isPending
                                ? 'Sending test…'
                                : 'Send test',
                            onSelect: () => {
                                if (!test.isPending)
                                    test.mutate({ params: { id: drain.id } })
                            },
                        },
                        {
                            label: 'Edit',
                            onSelect: () => {
                                setSheet(drain)
                            },
                        },
                        {
                            label: 'Delete',
                            tone: 'danger',
                            separatorBefore: true,
                            onSelect: () => {
                                setDoomed(drain)
                            },
                        },
                    ]}
                    rowActionsLabel={(drain) => `Actions for ${drain.name}`}
                />
            </Panel>

            <Panel
                title="Recent deliveries"
                description="One row per batch attempt chain. A failed batch retries with bounded backoff, then becomes dead-lettered; the local log is untouched."
                meta={`${String(deliveryRows.length)} loaded`}
            >
                <DataTable<LogDrainDelivery>
                    caption="Recent log drain deliveries"
                    rows={deliveryRows}
                    getRowId={(delivery) => delivery.id}
                    columns={deliveryColumns}
                    loading={deliveries.isPending}
                    error={
                        deliveries.isError && !deliveries.data ? (
                            <ReadError
                                what="the delivery log"
                                onRetry={() => void deliveries.refetch()}
                            />
                        ) : undefined
                    }
                    empty={
                        <EmptyState
                            title="No delivery recorded"
                            hint="A row appears when a drain sends a batch or you press Send test."
                        />
                    }
                    toolbar={
                        <Select
                            aria-label="Drain"
                            value={drainFilter}
                            onValueChange={setDrainFilter}
                            options={[
                                { value: ALL_DRAINS, label: 'All drains' },
                                ...drains.map((drain) => ({
                                    value: drain.id,
                                    label: drain.name,
                                })),
                            ]}
                            className="w-64"
                        />
                    }
                />
            </Panel>

            {sheet !== undefined ? (
                <LogDrainSheet
                    key={sheet?.id ?? 'new'}
                    drain={sheet}
                    onClose={() => {
                        setSheet(undefined)
                    }}
                />
            ) : null}

            <ConfirmDialog
                open={doomed !== null}
                onOpenChange={(open) => {
                    if (!open) setDoomed(null)
                }}
                title={`Delete ${doomed?.name ?? 'log drain'}?`}
                consequence="The destination and its delivery history are removed. New log lines stop being copied there; local logs are not affected."
                confirmLabel="Delete log drain"
                destructive
                pending={remove.pending}
                onConfirm={async () => {
                    if (doomed === null) return
                    await remove.mutateAsync(doomed.id)
                    setDoomed(null)
                }}
            />
        </PageFrame>
    )
}
