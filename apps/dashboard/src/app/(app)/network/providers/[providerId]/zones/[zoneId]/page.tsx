'use client'

import { useParams } from 'next/navigation'

import { ZoneDetail } from '@/domains/network/zones/panels/zone-detail'
import { decodeSegment } from '@/domains/network/zones/models/zone-model'

/**
 * One zone of a provider account: its facts and its records. Both ids come from the address;
 * the zone is looked up in the account's zone list, so a stale or foreign id says there is no such zone.
 */
export default function ProviderZonePage() {
    const params = useParams<{ providerId: string; zoneId: string }>()
    return (
        <ZoneDetail
            providerId={decodeSegment(params.providerId)}
            zoneId={decodeSegment(params.zoneId)}
        />
    )
}
