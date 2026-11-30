'use client'

import { useParams } from 'next/navigation'

import { ZonesTable } from '@/domains/network/zones/zones-table'
import { decodeSegment } from '@/domains/network/zones/zone-model'

/**
 * The zones of one provider account. The provider layout above draws the header and the tabs;
 * this page is the table. The account is read from the address, as the service pages read theirs.
 */
export default function ProviderZonesPage() {
    const params = useParams<{ providerId: string }>()
    return <ZonesTable providerId={decodeSegment(params.providerId)} />
}
