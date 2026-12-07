'use client'

import { useState } from 'react'

import type { SettingAppInstance } from '@deployer/bff-contracts'
import {
    Badge,
    ConfirmDialog,
    DataTable,
    EmptyState,
    MonoId,
    Panel,
    StatusMark,
    Time,
} from '@deployer/ui/dashboard'

import { useRevokeAppInstance } from '@/domains/settings/hooks'

const STATUS = {
    active: { tone: 'live', word: 'Active' },
    stale: { tone: 'fault', word: 'Stale' },
    revoked: { tone: 'idle', word: 'Revoked' },
} as const

/** Web app instances registered against this platform, and the way to cut one off. */
export function InstancesPanel({
    instances,
}: {
    instances: readonly SettingAppInstance[]
}) {
    const revoke = useRevokeAppInstance()
    const [target, setTarget] = useState<SettingAppInstance | null>(null)

    return (
        <Panel
            title="Platform web instances"
            meta={String(instances.length)}
            description="Each web app that registered itself with this platform holds its own token."
        >
            <DataTable
                caption="Web app instances registered with the platform"
                rows={instances}
                getRowId={(row) => row.id}
                columns={[
                    {
                        id: 'label',
                        header: 'Instance',
                        primary: true,
                        cell: (row) => (
                            <span className="flex flex-wrap items-center gap-2">
                                {row.label}
                                <Badge>
                                    {row.kind === 'managed'
                                        ? 'Managed'
                                        : 'External'}
                                </Badge>
                            </span>
                        ),
                    },
                    {
                        id: 'id',
                        header: 'Id',
                        hideBelow: 'md',
                        cell: (row) => <MonoId value={row.id} short />,
                    },
                    {
                        id: 'status',
                        header: 'Status',
                        cell: (row) => (
                            <StatusMark
                                tone={STATUS[row.status].tone}
                                word={STATUS[row.status].word}
                            />
                        ),
                    },
                    {
                        id: 'seen',
                        header: 'Last seen',
                        align: 'end',
                        cell: (row) => <Time value={row.lastSeenAt} />,
                    },
                ]}
                empty={
                    <EmptyState
                        title="No web instances registered"
                        hint="A web app that signs in to this API with its own token appears here."
                    />
                }
                rowActions={(row) =>
                    row.status === 'revoked'
                        ? []
                        : [
                              {
                                  label: 'Revoke instance',
                                  tone: 'danger',
                                  onSelect: () => {
                                      setTarget(row)
                                  },
                              },
                          ]
                }
                rowActionsLabel={(row) => `Actions for ${row.label}`}
                maxHeight="none"
            />
            <ConfirmDialog
                open={target !== null}
                onOpenChange={(open) => {
                    if (!open) setTarget(null)
                }}
                title={`Revoke instance ${target?.label ?? ''}?`}
                consequence="Its token stops working at once, so that web app can no longer call this API until it registers again."
                confirmLabel="Revoke instance"
                pending={revoke.pending}
                onConfirm={() =>
                    target
                        ? revoke.mutateAsync({ instanceId: target.id })
                        : undefined
                }
            />
        </Panel>
    )
}
