'use client'

import { useNetworkDnsProviders } from '@/domains/network/hooks'
import { ProviderOverview } from '@/domains/network/provider/provider-overview'
import { useProviderRouteId } from '@/domains/network/provider/use-provider-usage'

/**
 * The account's overview tab. The layout above has already shown the loading, not-found and error
 * states, so this only draws once the account is known.
 */
export default function ProviderOverviewPage() {
    const providerId = useProviderRouteId()
    const query = useNetworkDnsProviders()
    const provider = query.data?.providers.find(
        (entry) => entry.id === providerId
    )
    if (provider === undefined) return null
    return <ProviderOverview provider={provider} />
}
