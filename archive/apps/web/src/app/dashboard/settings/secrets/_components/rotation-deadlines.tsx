'use client'

import { useQuery } from '@tanstack/react-query'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '@n0safe-labs/ui/components/shadcn/card'

import { ExpiryBadge } from '@/components/dashboard/expiry-badge'
import { useNow } from '@/components/dashboard/use-now'
import {
    DataTableShell,
    type DataTableColumn,
} from '@/components/data-table/DataTableShell'
import { useActiveSessions, useApiKeys } from '@/domains/account/hooks'
import { dnsProviderEndpoints } from '@/domains/dns-providers/endpoints'
import { invitationEndpoints } from '@/domains/invitation/endpoints'
import {
    buildDeadlines,
    DEADLINE_BUCKET_LABEL,
    DEADLINE_KIND_LABEL,
    deadlineBucket,
    type DeadlineBucket,
    type DeadlineRow,
} from '@/domains/secrets/deadlines'
import { useCan } from '@/lib/access/permissions'

const BUCKET_VARIANT: Record<
    DeadlineBucket,
    'default' | 'secondary' | 'destructive' | 'outline'
> = {
    past: 'destructive',
    soon: 'default',
    later: 'outline',
}

/** The register is credential-wide, so it refreshes on the console tick, not a poll. */
const TICK_MS = 30_000

/**
 * Rotation deadlines (`N2`): everything with a date, nearest first.
 *
 * Four lists the web already reads feed it — the caller's API keys, the
 * pending invitations, the caller's sessions, and the DNS providers' last
 * check — so there is no endpoint and no second source of truth. A source the
 * account cannot read is simply absent: a 403 must not render as "nothing due".
 *
 * The invitations and providers hooks have no `enabled` option, so this card
 * reads their endpoints directly; a 403 would otherwise be a permanent error
 * line for anyone without `user:list` or `dns.provider:read`.
 */
export function RotationDeadlines() {
    const canListPeople = useCan('user:list')
    const canReadProviders = useCan('dns.provider:read')
    const keys = useApiKeys()
    const sessions = useActiveSessions()
    const invitations = useQuery({
        ...invitationEndpoints.list.queryOptions({
            input: { query: { status: 'pending' } },
        }),
        enabled: canListPeople,
    })
    const providers = useQuery({
        ...dnsProviderEndpoints.list.queryOptions({ input: {} }),
        enabled: canReadProviders,
    })

    const at = useNow(TICK_MS)

    const rows = buildDeadlines({
        apiKeys: keys.data ?? undefined,
        invitations: invitations.data?.data,
        sessions: sessions.data ?? undefined,
        providers: providers.data?.providers,
    })

    const columns: readonly DataTableColumn<DeadlineRow>[] = [
        {
            id: 'credential',
            header: 'Credential',
            priority: 1,
            cell: (row) => (
                <div className="min-w-0">
                    <span className="block max-w-64 truncate font-medium">
                        {row.subject}
                    </span>
                    {row.detail === null ? null : (
                        <span className="text-muted-foreground block font-mono text-xs">
                            {row.detail}
                        </span>
                    )}
                </div>
            ),
        },
        {
            id: 'kind',
            header: 'Kind',
            priority: 2,
            cell: (row) => DEADLINE_KIND_LABEL[row.kind],
        },
        {
            id: 'due',
            header: 'Stops working',
            priority: 3,
            cell: (row) => <ExpiryBadge at={row.at} />,
        },
        {
            id: 'state',
            header: 'State',
            priority: 4,
            cell: (row) => {
                // The bucket reads the clock. Before the first tick the
                // absolute date in the Due column is the honest answer, and a
                // bucket computed from 0 would call everything "later".
                if (at === 0) {
                    return <span className="text-muted-foreground">—</span>
                }
                const bucket = deadlineBucket(row, at)
                return (
                    <Badge variant={BUCKET_VARIANT[bucket]}>
                        {DEADLINE_BUCKET_LABEL[bucket]}
                    </Badge>
                )
            },
        },
    ]

    return (
        <Card>
            <CardHeader>
                <CardTitle>Rotation deadlines</CardTitle>
                <CardDescription>
                    Every credential with a deadline this account can see,
                    nearest first. A provider check is due 24 hours after the
                    last one.
                </CardDescription>
            </CardHeader>
            <CardContent>
                <DataTableShell
                    label="Rotation deadlines"
                    caption="API keys, pending invitations, sessions and provider checks, sorted by the date they stop working."
                    rows={rows}
                    columns={columns}
                    rowKey={(row) => row.id}
                    density="compact"
                    mobileFamily="A"
                    isLoading={
                        keys.isLoading ||
                        sessions.isLoading ||
                        invitations.isLoading ||
                        providers.isLoading
                    }
                    empty={
                        <p className="text-muted-foreground text-sm">
                            Nothing this account can see has a deadline — no
                            expiring keys, invitations or sessions, and every
                            provider check is current.
                        </p>
                    }
                />
            </CardContent>
        </Card>
    )
}
