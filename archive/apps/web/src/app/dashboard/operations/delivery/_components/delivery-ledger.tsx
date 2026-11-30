'use client'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@n0safe-labs/ui/components/shadcn/select'

import type { NotificationDelivery } from '@deployer/identity-contracts'

import { EmptyState } from '@/components/dashboard/EmptyState'
import { Time } from '@/components/dashboard/relative-time'
import {
    DataTableShell,
    type DataTableColumn,
} from '@/components/data-table/DataTableShell'

import {
    DELIVERY_KIND_WORD,
    DELIVERY_STATUS_TONE,
    DELIVERY_STATUS_WORD,
} from '../_utils/delivery-copy'

/**
 * Every attempt the dispatcher stored, newest first: alerts, tests and
 * suppressions, with the HTTP answer the target gave. This is the screen that
 * answers "why didn't I get paged" (`wave-3/27` §4.7) — it renders the row, it
 * never re-derives a verdict.
 */
export function DeliveryLedger({
    deliveries,
    channels,
    channelId,
    onChannelChange,
    isLoading,
    isFetching,
    error,
    onRetry,
    hasMore,
    loadingMore,
    onLoadMore,
}: {
    deliveries: readonly NotificationDelivery[]
    channels: readonly { readonly id: string; readonly name: string }[]
    /** The channel filter; empty means every channel. */
    channelId: string
    onChannelChange: (channelId: string) => void
    isLoading: boolean
    isFetching: boolean
    error: unknown
    onRetry: () => void
    hasMore: boolean
    loadingMore: boolean
    onLoadMore: () => void
}) {
    const columns: DataTableColumn<NotificationDelivery>[] = [
        {
            id: 'when',
            header: 'When',
            priority: 1,
            nowrap: true,
            cell: (row) => <Time iso={row.createdAt} />,
        },
        {
            id: 'channel',
            header: 'Channel',
            priority: 2,
            cell: (row) => (
                <span>{row.channelName ?? row.channelId.slice(0, 8)}</span>
            ),
        },
        {
            id: 'kind',
            header: 'Kind',
            priority: 3,
            cell: (row) => (
                <Badge variant="outline">{DELIVERY_KIND_WORD[row.kind]}</Badge>
            ),
        },
        {
            id: 'event',
            header: 'Event',
            priority: 4,
            cell: (row) => (
                <span className="font-mono text-xs">
                    {row.eventType ?? 'test notification'}
                </span>
            ),
        },
        {
            id: 'result',
            header: 'Result',
            priority: 5,
            cell: (row) => (
                <Badge variant={DELIVERY_STATUS_TONE[row.status]}>
                    {DELIVERY_STATUS_WORD[row.status]}
                </Badge>
            ),
        },
        {
            id: 'http',
            header: 'HTTP',
            align: 'end',
            priority: 6,
            nowrap: true,
            cell: (row) => (
                <span className="font-mono text-xs tabular-nums">
                    {row.statusCode === null ? '—' : String(row.statusCode)}
                </span>
            ),
        },
        {
            id: 'error',
            header: 'Answer',
            priority: 7,
            cell: (row) => (
                <span
                    className="text-muted-foreground text-xs"
                    title={row.error ?? undefined}
                >
                    {row.error ?? '—'}
                </span>
            ),
        },
    ]

    return (
        <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
                <label
                    htmlFor="ledger-channel"
                    className="text-muted-foreground text-sm"
                >
                    Channel
                </label>
                <Select
                    value={channelId === '' ? 'all' : channelId}
                    onValueChange={(value) => {
                        onChannelChange(value === 'all' ? '' : value)
                    }}
                >
                    <SelectTrigger id="ledger-channel" className="w-56">
                        <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                        <SelectItem value="all">Every channel</SelectItem>
                        {channels.map((channel) => (
                            <SelectItem key={channel.id} value={channel.id}>
                                {channel.name}
                            </SelectItem>
                        ))}
                    </SelectContent>
                </Select>
            </div>

            <DataTableShell
                label="Delivery attempts"
                caption="Every attempt the dispatcher recorded, newest first"
                rows={deliveries}
                columns={columns}
                rowKey={(row) => row.id}
                density="compact"
                mobileFamily="E"
                isLoading={isLoading}
                isFetching={isFetching}
                error={error}
                onRetry={onRetry}
                empty={
                    <EmptyState
                        title="No attempts recorded"
                        reason="The ledger fills when the dispatcher sends an event, or when you send a test from the channels tab. A suppression is recorded too, with its reason."
                    />
                }
                filtered={{
                    active: channelId !== '',
                    onClear: () => {
                        onChannelChange('')
                    },
                    label: 'this channel',
                }}
            />
            {hasMore ? (
                <div className="flex justify-center">
                    <Button
                        variant="outline"
                        size="sm"
                        disabled={loadingMore}
                        onClick={onLoadMore}
                    >
                        {loadingMore ? 'Loading…' : 'Load older attempts'}
                    </Button>
                </div>
            ) : null}
        </div>
    )
}
