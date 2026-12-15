'use client'

import { Plus, RefreshCw, Send } from 'lucide-react'
import { useState } from 'react'

import type { LogDrain } from '@deployer/bff-contracts'
import {
    Button,
    ConfirmDialog,
    DataTable,
    EmptyState,
    PageFrame,
    PageHeader,
    Panel,
    StatusMark,
    Switch,
    Time,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

import { isForbiddenError } from '@/lib/errors/http-errors'
import {
    useDeleteLogDrain,
    useFlushLogDrains,
    useLogDrainStatus,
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

import { SourceGate } from '../_components/source-gate'

import { DeliveryLedger } from './_components/delivery-ledger'
import { LogDrainSheet } from './_components/log-drain-sheet'

export default function LogDrainsPage() {
    const query = useLogDrains()
    const status = useLogDrainStatus()
    const flush = useFlushLogDrains()
    const test = useTestLogDrain()
    const toggle = useToggleLogDrain()
    const remove = useDeleteLogDrain()
    const [sheet, setSheet] = useState<LogDrain | null | undefined>(undefined)
    const [doomed, setDoomed] = useState<LogDrain | null>(null)

    const drains = query.data?.drains ?? []
    const statusRows =
        status.data?.drains ??
        drains.map((drain) => ({
            id: drain.id,
            name: drain.name,
            enabled: drain.enabled,
            lastDelivery: drain.lastDelivery,
        }))
    const queueStats = status.data?.queue ?? query.data?.queue
    const enabledCount = statusRows.filter((drain) => drain.enabled).length
    const latestDelivery = statusRows
        .flatMap((drain) =>
            drain.lastDelivery === null
                ? []
                : [{ drainName: drain.name, delivery: drain.lastDelivery }]
        )
        .sort(
            (left, right) =>
                new Date(right.delivery.createdAt).getTime() -
                new Date(left.delivery.createdAt).getTime()
        )[0]
    // Log-drain configuration is platform-administrator only. A member who opens
    // the route sees the denial, not an outage, and is not offered a control that
    // would only answer 403.
    const denied =
        query.isError &&
        query.data === undefined &&
        isForbiddenError(query.error)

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
                        No delivery yet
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

    return (
        <PageFrame>
            <PageHeader
                title="Log drains"
                description="Copy deployment logs and service/container logs to an HTTP webhook, a Loki instance or an OTLP collector. Delivery errors are recorded redacted; flush queued batches manually with Flush now. The local logs are always the record."
                actions={
                    <>
                        {denied ? null : (
                            <Button
                                variant="secondary"
                                loading={flush.pending}
                                onClick={() => {
                                    flush.mutate()
                                }}
                            >
                                <Send aria-hidden />
                                Flush now
                            </Button>
                        )}
                        <Button
                            variant="secondary"
                            loading={query.isFetching}
                            onClick={() => {
                                void query.refetch()
                            }}
                        >
                            <RefreshCw aria-hidden />
                            Refresh
                        </Button>
                        {denied ? null : (
                            <Button
                                variant="primary"
                                onClick={() => {
                                    setSheet(null)
                                }}
                            >
                                <Plus aria-hidden />
                                Add drain
                            </Button>
                        )}
                    </>
                }
            />

            {queueStats === undefined ? null : (
                <Panel
                    title="Status"
                    description="The bounded in-process buffer and the latest recorded delivery. A drain outage never stops local logging; lines left unsent when the buffer is full are counted as dropped."
                >
                    <div className="text-muted-foreground flex flex-wrap gap-x-6 gap-y-1 px-4 text-sm">
                        <span>
                            <span className="text-foreground font-medium">
                                {enabledCount}
                            </span>{' '}
                            of {statusRows.length} drains enabled
                        </span>
                        <span>
                            <span className="text-foreground font-medium">
                                {queueStats.depth}
                            </span>{' '}
                            waiting · capacity {queueStats.capacity}
                        </span>
                        <span>
                            <span className="text-foreground font-medium">
                                {queueStats.dropped}
                            </span>{' '}
                            dropped since start
                        </span>
                        <span>
                            Last delivery:{' '}
                            {latestDelivery === undefined ? (
                                'none yet'
                            ) : (
                                <span className="inline-flex items-center gap-1">
                                    <StatusMark
                                        {...DELIVERY_STATUS[
                                            latestDelivery.delivery.status
                                        ]}
                                    />
                                    <span className="text-foreground">
                                        {latestDelivery.drainName}
                                    </span>
                                    <Time
                                        value={
                                            latestDelivery.delivery.createdAt
                                        }
                                    />
                                    {latestDelivery.delivery.statusCode === null
                                        ? null
                                        : ` · HTTP ${String(
                                              latestDelivery.delivery.statusCode
                                          )}`}
                                </span>
                            )}
                        </span>
                    </div>
                </Panel>
            )}

            <Panel
                title="Destinations"
                description="Each enabled drain matches the saved filters and batches its own lines. Disabling one stops new sends without deleting its history."
            >
                <SourceGate
                    what="the log drains"
                    pending={query.isPending}
                    failed={
                        query.isError && query.data === undefined && !denied
                    }
                    denied={denied}
                    onRetry={() => {
                        void query.refetch()
                    }}
                >
                    <DataTable<LogDrain>
                        caption="Log drain destinations"
                        rows={drains}
                        getRowId={(drain) => drain.id}
                        columns={columns}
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
                                        test.mutate({
                                            params: { id: drain.id },
                                        })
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
                </SourceGate>
            </Panel>

            <DeliveryLedger drains={drains} />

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
                consequence="The destination and its delivery history are removed. New deployment and service log lines stop being copied there; local logs are not affected."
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
