'use client'

import { useParams } from 'next/navigation'

import { DomainsView } from '@/domains/network/domains/domains-view'
import { decodeSegment } from '@/domains/network/zones/models/zone-model'

/**
 * The domains the platform and the groups use, and whether this account answers for them. The
 * provider layout above draws the header and the tabs; this page is the body. The account is read
 * from the address, as the zones page reads it.
 */
export default function ProviderDomainsPage() {
    const params = useParams<{ providerId: string }>()
    return <DomainsView providerId={decodeSegment(params.providerId)} />
}
