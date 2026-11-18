'use client'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'

import type { IngressState } from '@deployer/fleet-contracts/modules/reachability/index'

import { EmptyState } from '@/components/dashboard'
import { DataTableShell } from '@/components/data-table/DataTableShell'
import { AuthDashboardNetwork } from '@/routes'


import { CopyButton } from '../../_components/copy-button'
import { LANE_COPY } from '../../_components/network-copy'

import { RecordStateWord, type RecordState } from './record-state'

type LaneRecord = IngressState['dns'][number]

const STATE: Record<LaneRecord['status'], RecordState> = {
    synced: 'synced',
    manual: 'manual',
    error: 'failed',
}

/**
 * The record sets the lanes planned, read-only: the reconciler writes them
 * through the account that owns each zone, so this table is evidence, not a
 * writer. `manual` carries the exact record to create; `failed` carries the
 * provider's message.
 */
export function LaneRecords({
    records,
    isLoading,
    isFetching,
    error,
    onRetry,
}: {
    records: readonly LaneRecord[]
    isLoading: boolean
    isFetching?: boolean
    error: unknown
    onRetry: () => void
}) {
    return (
        <DataTableShell
            label="Lane records"
            caption="The DNS records the enabled lanes need, as last reported"
            rows={records}
            rowKey={(record) => `${record.lane}:${record.name}`}
            mobileFamily="B"
            isLoading={isLoading}
            isFetching={isFetching}
            error={error}
            onRetry={onRetry}
            empty={
                <EmptyState
                    title="No record is needed by the current lanes"
                    reason="Only the local lane answers, and *.localhost resolves to loopback without a record. A private or public lane adds the records it needs."
                    action={{
                        label: 'Configure a lane',
                        href: AuthDashboardNetwork(),
                    }}
                />
            }
            columns={[
                {
                    id: 'record',
                    header: 'Record',
                    priority: 1,
                    cell: (record) => (
                        <span className="inline-flex items-center gap-2">
                            <span className="text-muted-foreground font-mono text-xs">
                                {record.type}
                            </span>
                            <code className="font-mono text-xs">
                                {record.name}
                            </code>
                            <CopyButton
                                value={record.name}
                                label={`Copy ${record.name}`}
                            />
                        </span>
                    ),
                },
                {
                    id: 'lane',
                    header: 'Lane',
                    priority: 2,
                    cell: (record) => (
                        <Badge variant="outline">
                            {LANE_COPY[record.lane].label}
                        </Badge>
                    ),
                },
                {
                    id: 'content',
                    header: 'Points to',
                    priority: 3,
                    cell: (record) => (
                        <span className="flex flex-wrap gap-1">
                            {record.contents.map((content) => (
                                <span
                                    key={content}
                                    className="inline-flex items-center gap-1"
                                >
                                    <code className="bg-muted rounded px-1.5 py-0.5 font-mono text-xs">
                                        {content}
                                    </code>
                                    <CopyButton
                                        value={content}
                                        label={`Copy ${content}`}
                                    />
                                </span>
                            ))}
                        </span>
                    ),
                },
                {
                    id: 'state',
                    header: 'State',
                    priority: 4,
                    cell: (record) => (
                        <RecordStateWord
                            state={STATE[record.status]}
                            detail={record.detail}
                        />
                    ),
                },
            ]}
        />
    )
}
