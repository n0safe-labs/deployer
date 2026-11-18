'use client'

import { RefreshCw, ShieldCheck } from 'lucide-react'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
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
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from '@n0safe-labs/ui/components/shadcn/table'

import { EmptyState, PageErrorState, PageHeader } from '@/components/dashboard'
import {
    useCertificates,
    useRefreshCertificates,
} from '@/domains/reachability/hooks'

import { useNetworkAction } from '../_components/use-network-action'

const STATUS = {
    valid: { label: 'Valid', variant: 'secondary' as const },
    expiring: { label: 'Expiring', variant: 'outline' as const },
    expired: { label: 'Expired', variant: 'destructive' as const },
    missing: { label: 'No certificate', variant: 'outline' as const },
}

function date(value: string | null): string {
    if (value === null) return '—'
    return new Date(value).toLocaleString()
}

/**
 * The certificate inventory (NET-032). Every row is the result of a real TLS
 * handshake; `missing` is a first-class status carrying the reason, so a host
 * that never presented a certificate is visible instead of absent.
 */
export function CertificatesView() {
    const query = useCertificates()
    const refresh = useRefreshCertificates()
    const { run } = useNetworkAction()

    return (
        <div className="flex flex-col gap-6">
            <PageHeader
                eyebrow="Network"
                title="Certificates"
                description="TLS certificates of verified domains, read from a real handshake. Expiring certificates alert through the notification channels."
                actions={
                    <Button
                        variant="outline"
                        size="sm"
                        disabled={refresh.isPending}
                        onClick={() => {
                            void run('Certificates probed', () =>
                                refresh.mutateAsync({})
                            )
                        }}
                    >
                        <RefreshCw
                            className={
                                refresh.isPending
                                    ? 'mr-1.5 size-3.5 animate-spin'
                                    : 'mr-1.5 size-3.5'
                            }
                        />
                        Probe now
                    </Button>
                }
            />

            <Card>
                <CardHeader>
                    <CardTitle>Domain certificates</CardTitle>
                    <CardDescription>
                        Probed daily. A domain whose certificate cannot be read
                        is listed as “No certificate” with the reason from the
                        probe — never as valid.
                    </CardDescription>
                </CardHeader>
                <CardContent>
                    {query.isLoading ? (
                        <div className="space-y-2">
                            <Skeleton className="h-8 w-full" />
                            <Skeleton className="h-8 w-full" />
                        </div>
                    ) : query.isError ? (
                        <PageErrorState
                            title="Certificates are not available"
                            message={
                                query.error.message ||
                                'Reading the certificate inventory requires an operator or administrator role.'
                            }
                            onRetry={() => void query.refetch()}
                        />
                    ) : (query.data?.certificates ?? []).length === 0 ? (
                        <EmptyState
                            icon={ShieldCheck}
                            title="No certificate observed yet"
                            description="The inventory fills after the first sweep of a verified domain. Probe now to run it immediately."
                            compact
                        />
                    ) : (
                        <div className="overflow-x-auto">
                            <Table>
                                <TableHeader>
                                    <TableRow>
                                        <TableHead>Host</TableHead>
                                        <TableHead>Status</TableHead>
                                        <TableHead>Issuer</TableHead>
                                        <TableHead>Expires</TableHead>
                                        <TableHead>Last probe</TableHead>
                                        <TableHead>Detail</TableHead>
                                    </TableRow>
                                </TableHeader>
                                <TableBody>
                                    {(query.data?.certificates ?? []).map(
                                        (certificate) => {
                                            const status =
                                                STATUS[certificate.status]
                                            return (
                                                <TableRow
                                                    key={certificate.id}
                                                >
                                                    <TableCell className="font-mono text-sm">
                                                        {certificate.host}
                                                    </TableCell>
                                                    <TableCell>
                                                        <Badge
                                                            variant={
                                                                status.variant
                                                            }
                                                        >
                                                            {status.label}
                                                        </Badge>
                                                    </TableCell>
                                                    <TableCell className="text-sm">
                                                        {certificate.issuer ??
                                                            '—'}
                                                    </TableCell>
                                                    <TableCell className="text-sm">
                                                        {date(
                                                            certificate.notAfter
                                                        )}
                                                    </TableCell>
                                                    <TableCell className="text-muted-foreground text-sm">
                                                        {date(
                                                            certificate.lastCheckedAt
                                                        )}
                                                    </TableCell>
                                                    <TableCell className="text-muted-foreground max-w-xs text-xs">
                                                        {certificate.lastError ??
                                                            '—'}
                                                    </TableCell>
                                                </TableRow>
                                            )
                                        }
                                    )}
                                </TableBody>
                            </Table>
                        </div>
                    )}
                </CardContent>
            </Card>
        </div>
    )
}
