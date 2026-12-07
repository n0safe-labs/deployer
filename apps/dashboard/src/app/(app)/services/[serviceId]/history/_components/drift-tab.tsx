'use client'

import {
    DataTable,
    EmptyState,
    NotChecked,
    Panel,
    ReadError,
    Time,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

import { useDrift } from '@/domains/service-config/hooks'
import type { DriftItem } from '@/domains/service-config/model'

export function DriftTab({ serviceId }: { serviceId: string }) {
    const drift = useDrift(serviceId)
    const rows = drift.data?.items ?? []
    const denied = (drift.data?.denied ?? []).length > 0

    const columns: DataTableColumn<DriftItem>[] = [
        {
            id: 'setting',
            header: 'Setting',
            primary: true,
            cell: (item) => (
                <div className="min-w-0">
                    <span>{item.setting}</span>
                    <p className="text-muted-foreground max-w-[40ch] text-sm md:hidden">
                        {item.note}
                    </p>
                </div>
            ),
        },
        {
            id: 'declared',
            header: 'Declared',
            cell: (item) => (
                <span className="font-mono text-sm">{item.declared}</span>
            ),
        },
        {
            id: 'running',
            header: 'Running',
            cell: (item) => (
                <span className="font-mono text-sm">{item.running}</span>
            ),
        },
        {
            id: 'note',
            header: 'Why it differs',
            hideBelow: 'md',
            cell: (item) => (
                <span className="text-muted-foreground text-sm">
                    {item.note}
                </span>
            ),
        },
        {
            id: 'detected',
            header: 'Detected',
            align: 'end',
            hideBelow: 'sm',
            cell: (item) => <Time value={item.detectedAt} />,
        },
    ]

    return (
        <Panel
            title="Drift"
            description="Settings where the running service differs from its declared configuration."
            meta={drift.data && !denied ? String(rows.length) : undefined}
        >
            {drift.data && drift.data.notChecked.length > 0 ? (
                <div className="p-4">
                    <NotChecked
                        sources={drift.data.notChecked}
                        onRetry={() => void drift.refetch()}
                    >
                        The repository plan could not be read, so drift is
                        unknown — not empty.
                    </NotChecked>
                </div>
            ) : null}
            <DataTable
                caption="Settings that differ from the declared configuration"
                rows={rows}
                getRowId={(item) => item.id}
                columns={columns}
                maxHeight="none"
                loading={drift.isPending}
                error={
                    drift.isError && !drift.data ? (
                        <ReadError
                            what="the running state"
                            onRetry={() => void drift.refetch()}
                        />
                    ) : undefined
                }
                empty={
                    denied ? (
                        <EmptyState
                            title="You may not read drift"
                            hint="This caller was refused the running state. Ask an administrator for access."
                        />
                    ) : drift.data &&
                      drift.data.notChecked.length > 0 ? undefined : (
                        <EmptyState
                            title="No drift"
                            hint="The running service matches the configuration declared for it."
                        />
                    )
                }
            />
        </Panel>
    )
}
