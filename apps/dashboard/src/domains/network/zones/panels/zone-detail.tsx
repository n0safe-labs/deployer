'use client'

import {
    Missing,
    ReadError,
    SkeletonCard,
    SkeletonRows,
} from '@deployer/ui/dashboard'

import { AppLink } from '@/lib/nav/app-link'

import { providerHref } from '../../provider/models/provider-model'

import { RecordsPanel } from './records-panel'
import { CouldNotRead } from './small-parts'
import { useZone, useZoneProvider } from '../hooks/use-zones'
import { ZoneHeader } from './zone-header'

/** One zone: its facts, then its records. */
export function ZoneDetail({
    providerId,
    zoneId,
}: {
    providerId: string
    zoneId: string
}) {
    const { query, zone } = useZone(providerId, zoneId)
    const { label } = useZoneProvider(providerId)
    const data = query.data
    const retry = () => {
        void query.refetch()
    }

    return (
        <div className="space-y-6">
            <p>
                <AppLink
                    href={providerHref(providerId, 'zones')}
                    className="text-primary text-sm font-medium hover:underline"
                >
                    <span aria-hidden>← </span>All zones
                </AppLink>
            </p>
            {query.isPending ? (
                <div role="status" aria-busy="true" className="space-y-6">
                    <span className="sr-only">Reading the zone</span>
                    <SkeletonCard lines={4} />
                    <div className="border-border bg-card overflow-hidden rounded-lg border">
                        <SkeletonRows rows={5} />
                    </div>
                </div>
            ) : data === undefined ? (
                <ReadError what="this zone" onRetry={retry} />
            ) : data.notChecked.includes('zones') ? (
                <CouldNotRead
                    what="zones"
                    detail={data.detail}
                    onRetry={retry}
                />
            ) : zone === undefined ? (
                <Missing
                    what="zone with this id in this account"
                    hint="It was removed, or the link is from another account. Open the account’s zones to see what it serves."
                    action={{
                        label: 'Open all zones',
                        href: providerHref(providerId, 'zones'),
                    }}
                />
            ) : (
                <>
                    <ZoneHeader providerId={providerId} zone={zone} />
                    <RecordsPanel
                        providerId={providerId}
                        zoneId={zone.id}
                        zoneName={zone.name}
                        providerLabel={label}
                    />
                </>
            )}
        </div>
    )
}
