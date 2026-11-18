'use client'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'

import { EmptyState } from '@/components/dashboard/EmptyState'
import { Time } from '@/components/dashboard/relative-time'
import {
    DataTableShell,
    type DataTableColumn,
} from '@/components/data-table/DataTableShell'
import { AuthDashboardOperationsDelivery } from '@/routes'

import {
    DELIVERY_TONE,
    DELIVERY_WORD,
    type IncidentDelivery,
} from '../_utils/strip'

/**
 * Delivery history, rendered verbatim (`35 §4.6`): the channel, the attempt
 * time, the status word, the HTTP code and the error the dispatcher recorded.
 * Nothing here is re-derived; a suppressed attempt is not called "sent".
 */
export function DeliveryTable({
    deliveries,
}: {
    deliveries: readonly IncidentDelivery[]
}) {
    const columns: DataTableColumn<IncidentDelivery>[] = [
        {
            id: 'channel',
            header: 'Channel',
            priority: 1,
            cell: (row) => (
                <span>{row.channelName ?? row.channelId.slice(0, 8)}</span>
            ),
        },
        {
            id: 'status',
            header: 'Result',
            priority: 2,
            cell: (row) => (
                <Badge variant={DELIVERY_TONE[row.status]}>
                    {DELIVERY_WORD[row.status]}
                </Badge>
            ),
        },
        {
            id: 'code',
            header: 'HTTP',
            align: 'end',
            priority: 3,
            nowrap: true,
            cell: (row) => (
                <span className="font-mono text-xs tabular-nums">
                    {row.statusCode === null ? '—' : String(row.statusCode)}
                </span>
            ),
        },
        {
            id: 'attempt',
            header: 'Attempt',
            priority: 4,
            nowrap: true,
            cell: (row) => (
                <Time
                    iso={row.createdAt}
                    className="text-muted-foreground font-mono text-xs tabular-nums"
                />
            ),
        },
        {
            id: 'error',
            header: 'Error',
            priority: 5,
            cell: (row) => (
                <span className="text-muted-foreground text-xs break-words">
                    {row.error ?? '—'}
                </span>
            ),
        },
    ]

    return (
        <DataTableShell
            label="Notification delivery attempts"
            caption="Notification delivery attempts"
            rows={[...deliveries]}
            columns={columns}
            rowKey={(row) => row.id}
            mobileFamily="B"
            density="compact"
            empty={
                <EmptyState
                    title="No delivery attempts recorded"
                    reason="The dispatcher writes one row per channel attempt. This incident has none in its window — either no channel was subscribed or the campaign was opened before deliveries were recorded."
                    action={{
                        label: 'Open delivery settings',
                        href: AuthDashboardOperationsDelivery(),
                    }}
                />
            }
        />
    )
}
