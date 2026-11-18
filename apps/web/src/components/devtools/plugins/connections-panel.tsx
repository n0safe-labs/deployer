'use client'

import { useState } from 'react'

import {
    Alert,
    AlertDescription,
    AlertTitle,
} from '@n0safe-labs/ui/components/shadcn/alert'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '@n0safe-labs/ui/components/shadcn/card'
import { Skeleton } from '@n0safe-labs/ui/components/shadcn/skeleton'

import {
    AgentConnectionsCard,
    ConnectedAccountsCard,
} from '@/components/account/security-cards'
import { ExpiryBadge } from '@/components/dashboard/expiry-badge'
import { Time } from '@/components/dashboard/relative-time'
import {
    DataTableShell,
    type DataTableColumn,
} from '@/components/data-table/DataTableShell'
import {
    describeUserAgent,
    revokeSession,
    useActiveSessions,
} from '@/domains/account/hooks'

/**
 * DevTools panel: connections.
 *
 * The cross-cutting view of "what is wired to this account". The profile and
 * account pages each show part of this in context; here they sit together
 * because these are the relationships that explain a session — which provider
 * created it, which device holds it, which agent can act through it.
 *
 * Deliberately read-mostly: revoking a device is the one mutation, because it
 * is the one thing you want to do the moment you notice a device you do not
 * recognise. Everything else defers to the page that owns the fuller workflow.
 */

/** Devices holding a session, with revoke. */
function SessionsCard() {
    const { data, error, isLoading, reload } = useActiveSessions()
    const sessions = data ?? []
    const [busy, setBusy] = useState<string | null>(null)

    if (isLoading) {
        return (
            <Card>
                <CardHeader>
                    <CardTitle>Devices</CardTitle>
                </CardHeader>
                <CardContent className="space-y-2">
                    {Array.from({ length: 2 }).map((_, i) => (
                        <Skeleton key={i} className="h-10 w-full" />
                    ))}
                </CardContent>
            </Card>
        )
    }

    if (error) {
        return (
            <Card>
                <CardHeader>
                    <CardTitle>Devices</CardTitle>
                </CardHeader>
                <CardContent>
                    <Alert variant="destructive">
                        <AlertTitle>Could not load devices</AlertTitle>
                        <AlertDescription>{error}</AlertDescription>
                    </Alert>
                </CardContent>
            </Card>
        )
    }

    const handleRevoke = async (token: string) => {
        setBusy(token)
        try {
            await revokeSession(token)
            await reload()
        } finally {
            setBusy(null)
        }
    }

    const columns: readonly DataTableColumn<(typeof sessions)[number]>[] = [
        {
            id: 'device',
            header: 'Device',
            priority: 1,
            cell: (s) => (
                <span className="font-medium">
                    {describeUserAgent(s.userAgent)}
                </span>
            ),
        },
        {
            id: 'ip',
            header: 'IP',
            priority: 2,
            cell: (s) => (
                <span className="font-mono text-xs">{s.ipAddress ?? '—'}</span>
            ),
        },
        {
            id: 'signed-in',
            header: 'Signed in',
            priority: 3,
            cell: (s) => (
                <span className="text-xs">
                    <Time iso={s.createdAt} fallback="—" />
                </span>
            ),
        },
        {
            id: 'expires',
            header: 'Expires',
            priority: 4,
            cell: (s) => (
                <span className="text-xs">
                    <ExpiryBadge at={s.expiresAt} fallback="—" />
                </span>
            ),
        },
    ]

    return (
        <Card>
            <CardHeader>
                <CardTitle>Devices</CardTitle>
                <CardDescription>
                    {sessions.length} session{sessions.length === 1 ? '' : 's'}{' '}
                    can reach this account.
                </CardDescription>
            </CardHeader>
            <CardContent>
                <DataTableShell
                    label="Devices"
                    caption="Sessions that can reach this account, with the address, sign-in time and expiry of each."
                    rows={sessions}
                    columns={columns}
                    rowKey={(s) => s.id}
                    mobileFamily="A"
                    rowActionsHeader={null}
                    empty={
                        <p className="text-muted-foreground text-sm">
                            No sessions reported.
                        </p>
                    }
                    rowActions={(s) => (
                        <Button
                            size="sm"
                            variant="ghost"
                            disabled={busy === s.token}
                            aria-label="Revoke this session"
                            onClick={() => void handleRevoke(s.token)}
                        >
                            {busy === s.token ? 'Revoking…' : 'Revoke'}
                        </Button>
                    )}
                />
            </CardContent>
        </Card>
    )
}

export function ConnectionsPanel() {
    return (
        <div className="flex h-full flex-col gap-4 overflow-auto p-4">
            <SessionsCard />
            <ConnectedAccountsCard />
            <AgentConnectionsCard />
        </div>
    )
}

export default ConnectionsPanel
