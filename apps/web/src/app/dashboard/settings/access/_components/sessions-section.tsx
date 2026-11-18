'use client'

import { useState } from 'react'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'

import { userSessionSchema } from '@deployer/identity-contracts'

import { EmptyState } from '@/components/dashboard'
import { Time } from '@/components/dashboard/relative-time'
import {
    DataTableShell,
    type DataTableColumn,
} from '@/components/data-table/DataTableShell'
import { ConfirmDestructive } from '@/components/forms'
import { describeUserAgent } from '@/domains/account/hooks'
import {
    useRevokeUserSession,
    useUserSessions,
} from '@/domains/admin/hooks'
import { useCan } from '@/lib/access/permissions'

import type { z } from 'zod'

type UserSession = z.infer<typeof userSessionSchema>

/**
 * Every credential an account holds right now.
 *
 * Revoking one is irreversible, so it names the device and goes through the
 * shared consequence dialog. The session the viewer is looking through is
 * marked and cannot be revoked from here.
 */
export function SessionsSection({
    userId,
    currentSessionId,
}: {
    userId: string
    currentSessionId: string | undefined
}) {
    const canList = useCan('session:list')
    const canRevoke = useCan('session:revoke')
    const sessions = useUserSessions(userId, { enabled: canList })
    const revoke = useRevokeUserSession()
    const [target, setTarget] = useState<UserSession | null>(null)

    const rows = sessions.data?.data ?? []

    const columns: readonly DataTableColumn<UserSession>[] = [
        {
            id: 'device',
            header: 'Device',
            priority: 1,
            cell: (session) => (
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <span className="truncate">
                        {describeUserAgent(session.userAgent)}
                    </span>
                    {session.id === currentSessionId ? (
                        <Badge variant="outline" className="text-xs">
                            This device
                        </Badge>
                    ) : null}
                </div>
            ),
        },
        {
            id: 'ip',
            header: 'Address',
            priority: 2,
            cell: (session) => (
                <span className="font-mono text-xs">
                    {session.ipAddress ?? '—'}
                </span>
            ),
        },
        {
            id: 'signed-in',
            header: 'Signed in',
            priority: 3,
            cell: (session) => <Time iso={session.createdAt} />,
        },
        {
            id: 'expires',
            header: 'Expires',
            priority: 4,
            cell: (session) => <Time iso={session.expiresAt} />,
        },
    ]

    if (!canList) {
        return (
            <section aria-labelledby="sessions" className="space-y-2">
                <h2 id="sessions" className="text-lg font-semibold">
                    Sessions
                </h2>
                <p className="text-muted-foreground max-w-prose text-sm">
                    Listing sessions needs the <code>session:list</code>{' '}
                    capability.
                </p>
            </section>
        )
    }

    return (
        <section aria-labelledby="sessions" className="space-y-3">
            <div>
                <h2 id="sessions" className="text-lg font-semibold">
                    Sessions
                </h2>
                <p className="text-muted-foreground max-w-prose text-sm">
                    Devices that can act as this person. Revoking one ends it
                    immediately; it does not change the password.
                </p>
            </div>

            <DataTableShell
                label="Sessions"
                rows={rows}
                columns={columns}
                rowKey={(session) => session.id}
                mobileFamily="A"
                isLoading={sessions.isPending}
                isFetching={sessions.isFetching && !sessions.isPending}
                error={sessions.error}
                onRetry={() => {
                    void sessions.refetch()
                }}
                empty={
                    <EmptyState
                        title="No active sessions"
                        reason="The next sign-in creates one."
                        compact
                    />
                }
                rowActions={(session) =>
                    session.id === currentSessionId ? (
                        <span className="text-muted-foreground text-xs">
                            Current
                        </span>
                    ) : canRevoke ? (
                        <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                                setTarget(session)
                            }}
                        >
                            Revoke
                        </Button>
                    ) : null
                }
                rowActionsHeader={null}
            />

            {target === null ? null : (
                <ConfirmDestructive
                    open
                    level="consequence"
                    title="Revoke this session"
                    objectName={`${describeUserAgent(target.userAgent)}${target.ipAddress === null ? '' : ` · ${target.ipAddress}`}`}
                    confirmLabel="Revoke session"
                    consequence="The device is signed out immediately. The person keeps their account and password. Revoking needs a passkey verification from the last five minutes."
                    pending={revoke.isPending}
                    onOpenChange={(open) => {
                        if (!open) setTarget(null)
                    }}
                    onConfirm={async () => {
                        await revoke.mutateAsync({
                            userId,
                            sessionId: target.id,
                        })
                        await sessions.refetch()
                        setTarget(null)
                    }}
                />
            )}
        </section>
    )
}
