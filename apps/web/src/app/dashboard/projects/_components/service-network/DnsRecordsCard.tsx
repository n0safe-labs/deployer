'use client'

import { Globe } from 'lucide-react'
import { toast } from 'sonner'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
    CardTitle,
} from '@n0safe-labs/ui/components/shadcn/card'

import {
    DataTableShell,
    type DataTableColumn,
} from '@/components/data-table/DataTableShell'
import { useProvisionServiceDnsRecord } from '@/domains/service/hooks'
import {
    getErrorMessage,
    isDefinedORPCError,
    UNKNOWN_ORPC_ERROR_MESSAGE,
} from '@/lib/orpc/typed-errors'

import { ProvisionRecordDialog } from './ProvisionRecordDialog'

export interface DnsRecordRow {
    id: string
    name: string
    type: string
    content: string
    ttl: number
    proxied: boolean
}

/** Live zone records, plus the provision dialog once a zone is chosen. */
export function DnsRecordsCard({
    serviceId,
    zoneId,
    zoneName,
    records,
}: {
    serviceId: string
    zoneId: string
    zoneName: string
    records: readonly DnsRecordRow[]
}) {
    const provision = useProvisionServiceDnsRecord()
    const columns: readonly DataTableColumn<DnsRecordRow>[] = [
        {
            id: 'name',
            header: 'Name',
            priority: 1,
            cell: (record) => (
                <span className="font-mono text-sm">{record.name}</span>
            ),
        },
        {
            id: 'type',
            header: 'Type',
            priority: 2,
            cell: (record) => <Badge variant="outline">{record.type}</Badge>,
        },
        {
            id: 'content',
            header: 'Content',
            priority: 3,
            cell: (record) => (
                <span
                    className="text-muted-foreground block max-w-64 truncate font-mono text-sm"
                    title={record.content}
                >
                    {record.content}
                </span>
            ),
        },
        {
            id: 'ttl',
            header: 'TTL',
            align: 'end',
            priority: 4,
            cell: (record) => (
                <span className="text-muted-foreground text-sm">
                    {record.ttl}
                </span>
            ),
        },
        {
            id: 'proxy',
            header: 'Proxy',
            priority: 5,
            cell: (record) =>
                record.proxied ? (
                    <Badge variant="secondary">proxied</Badge>
                ) : (
                    <Badge variant="outline">DNS only</Badge>
                ),
        },
    ]

    return (
        <Card>
            <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
                <div>
                    <CardTitle className="flex items-center gap-2 text-sm">
                        <Globe aria-hidden className="text-muted-foreground size-4" /> DNS
                        records
                    </CardTitle>
                    <CardDescription>
                        {zoneName
                            ? `Live records in zone ${zoneName}.`
                            : 'Select a zone above to see its DNS records.'}
                    </CardDescription>
                </div>
                {zoneId ? (
                    <ProvisionRecordDialog
                        zoneName={zoneName}
                        pending={provision.isPending}
                        onProvision={async (payload) => {
                            try {
                                const res = await provision.mutateAsync({
                                    params: { id: serviceId },
                                    body: payload,
                                })
                                toast.success(res.message)
                                return true
                            } catch (err) {
                                toast.error('Failed to create record', {
                                    description: isDefinedORPCError(err)
                                        ? getErrorMessage(err, 'Unknown error')
                                        : UNKNOWN_ORPC_ERROR_MESSAGE,
                                })
                                return false
                            }
                        }}
                    />
                ) : null}
            </CardHeader>
            <CardContent>
                <DataTableShell
                    label="DNS records"
                    caption={`Records currently published in ${zoneName || 'the selected zone'}.`}
                    rows={records}
                    columns={columns}
                    rowKey={(record) => record.id}
                    mobileFamily="A"
                    empty={
                        <p className="text-muted-foreground text-sm">
                            {zoneId
                                ? 'No records found in this zone, or the provider is unreachable. Check the provider account under Network → DNS.'
                                : 'No zone resolved yet. Pick a provider and zone above (or set them on the project) to see records.'}
                        </p>
                    }
                />
            </CardContent>
        </Card>
    )
}
