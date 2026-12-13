'use client'

import { useState } from 'react'

import {
    Badge,
    Button,
    ConfirmDialog,
    DataTable,
    EmptyState,
    Panel,
    ReadError,
    Time,
} from '@deployer/ui/dashboard'

import { describeUserAgent } from '@/domains/settings/format'
import {
    useRevokeOtherSessions,
    useRevokeSession,
    useSessions,
    type SessionRow,
} from '@/domains/settings/hooks'
import { useSession } from '@/lib/auth'

/** Every device that holds a session for this account, and the way to sign each out. */
export function SessionsPanel({ readOnly = false }: { readOnly?: boolean }) {
    const query = useSessions()
    const { data: session } = useSession()
    const revoke = useRevokeSession()
    const revokeOthers = useRevokeOtherSessions()
    const [target, setTarget] = useState<SessionRow | null>(null)
    const [othersOpen, setOthersOpen] = useState(false)

    const currentId = (session as { session?: { id?: string } } | null)?.session
        ?.id
    const rows = query.data ?? []
    const others = rows.filter((row) => row.id !== currentId)

    return (
        <Panel
            title="Signed-in devices"
            meta={query.data ? String(rows.length) : undefined}
            description="Every device that can reach this account, not only this browser."
            actions={
                <Button
                    size="sm"
                    disabled={readOnly || others.length === 0}
                    onClick={() => {
                        setOthersOpen(true)
                    }}
                >
                    Sign out other devices
                </Button>
            }
        >
            <DataTable
                caption="Devices signed in to this account"
                rows={rows}
                getRowId={(row) => row.id}
                columns={[
                    {
                        id: 'device',
                        header: 'Device',
                        primary: true,
                        cell: (row) => (
                            <span className="flex flex-wrap items-center gap-2">
                                {describeUserAgent(row.userAgent)}
                                {row.id === currentId ? (
                                    <Badge>This device</Badge>
                                ) : null}
                            </span>
                        ),
                    },
                    {
                        id: 'address',
                        header: 'Address',
                        hideBelow: 'md',
                        cell: (row) => row.ipAddress ?? 'Not reported',
                    },
                    {
                        id: 'started',
                        header: 'Signed in',
                        hideBelow: 'sm',
                        align: 'end',
                        cell: (row) => <Time value={row.createdAt} />,
                    },
                    {
                        id: 'expires',
                        header: 'Expires',
                        align: 'end',
                        cell: (row) => <Time value={row.expiresAt} />,
                    },
                ]}
                loading={query.isPending}
                error={
                    query.isError && !query.data ? (
                        <ReadError
                            what="your signed-in devices"
                            onRetry={() => void query.refetch()}
                        />
                    ) : undefined
                }
                empty={
                    <EmptyState
                        title="No sessions found"
                        hint="Your own session should be listed here. Refresh the page; if it stays empty, sign in again."
                    />
                }
                rowActions={(row) =>
                    readOnly || row.id === currentId
                        ? []
                        : [
                              {
                                  label: 'Sign out device',
                                  tone: 'danger',
                                  onSelect: () => {
                                      setTarget(row)
                                  },
                              },
                          ]
                }
                rowActionsLabel={(row) =>
                    `Actions for ${describeUserAgent(row.userAgent)}`
                }
                maxHeight="none"
            />

            <ConfirmDialog
                open={target !== null}
                onOpenChange={(open) => {
                    if (!open) setTarget(null)
                }}
                title={`Sign out ${describeUserAgent(target?.userAgent)}?`}
                consequence="That device is signed out at once and has to sign in again."
                confirmLabel="Sign out device"
                pending={revoke.pending}
                onConfirm={() =>
                    target ? revoke.mutateAsync(target.token) : undefined
                }
            />

            <ConfirmDialog
                open={othersOpen}
                onOpenChange={setOthersOpen}
                title="Sign out every other device?"
                consequence={`${String(others.length)} ${others.length === 1 ? 'device is' : 'devices are'} signed out at once. This device stays signed in.`}
                confirmLabel="Sign out other devices"
                pending={revokeOthers.pending}
                onConfirm={() => revokeOthers.mutateAsync()}
            />
        </Panel>
    )
}
