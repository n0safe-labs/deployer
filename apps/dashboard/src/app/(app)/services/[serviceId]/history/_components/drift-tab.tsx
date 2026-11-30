'use client'

import { useState } from 'react'

import { useDrift, useReconcileDrift } from '@/domains/service-config/hooks'
import type { DriftItem } from '@/domains/service-config/mock'
import type { ServiceIdentity } from '@/domains/service-config/model'
import { PreviewBadge } from '@/mocks/preview-note'

import {
    Button,
    ConfirmDialog,
    DataTable,
    EmptyState,
    Panel,
    ReadError,
    Time,
    type DataTableColumn,
} from '@deployer/ui/dashboard'

export function DriftTab({
    serviceId,
    identity,
}: {
    serviceId: string
    identity: ServiceIdentity
}) {
    const drift = useDrift(serviceId, identity)
    const reconcile = useReconcileDrift(serviceId)
    const [target, setTarget] = useState<DriftItem[] | null>(null)
    const rows = drift.data ?? []

    const columns: DataTableColumn<DriftItem>[] = [
        {
            id: 'setting',
            header: 'Setting',
            primary: true,
            cell: (item) => (
                <div className="min-w-0">
                    <span>{item.setting}</span>
                    <p className="text-muted-foreground max-w-[40ch] text-sm md:hidden">{item.note}</p>
                </div>
            ),
        },
        {
            id: 'declared',
            header: 'Declared',
            cell: (item) => <span className="font-mono text-sm">{item.declared}</span>,
        },
        {
            id: 'running',
            header: 'Running',
            cell: (item) => <span className="font-mono text-sm">{item.running}</span>,
        },
        {
            id: 'note',
            header: 'Why it differs',
            hideBelow: 'md',
            cell: (item) => <span className="text-muted-foreground text-sm">{item.note}</span>,
        },
        {
            id: 'detected',
            header: 'Detected',
            align: 'end',
            hideBelow: 'sm',
            cell: (item) => <Time value={item.detectedAt} />,
        },
    ]

    const label = (items: DriftItem[]) =>
        items.length === 1 ? (items[0]?.setting ?? 'this setting') : `${String(items.length)} settings`

    return (
        <Panel
            title="Drift"
            description="Settings where the running service differs from its declared configuration."
            meta={drift.data ? String(rows.length) : undefined}
            actions={
                <>
                    <PreviewBadge />
                    <Button
                        size="sm"
                        variant="primary"
                        disabled={rows.length === 0}
                        onClick={() => {
                            setTarget(rows)
                        }}
                    >
                        Reconcile all
                    </Button>
                </>
            }
        >
            <DataTable
                caption="Settings that differ from the declared configuration"
                rows={rows}
                getRowId={(item) => item.id}
                columns={columns}
                maxHeight="none"
                loading={drift.isPending}
                error={
                    drift.isError && !drift.data ? (
                        <ReadError what="the running state" onRetry={() => void drift.refetch()} />
                    ) : undefined
                }
                empty={
                    <EmptyState
                        title="No drift"
                        hint="The running service matches the configuration declared for it."
                    />
                }
                rowActions={(item) => [
                    {
                        label: 'Reconcile',
                        onSelect: () => {
                            setTarget([item])
                        },
                    },
                ]}
                rowActionsLabel={(item) => `Actions for ${item.setting}`}
            />
            <ConfirmDialog
                open={target !== null}
                onOpenChange={(open) => {
                    if (!open) setTarget(null)
                }}
                title={`Reconcile ${target ? label(target) : ''}?`}
                consequence="The running service is changed to match the declared values. Replica and memory changes can restart instances."
                confirmLabel="Reconcile"
                pending={reconcile.pending}
                onConfirm={() => (target ? reconcile.mutateAsync(target.map((item) => item.id)) : undefined)}
            />
        </Panel>
    )
}
