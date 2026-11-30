'use client'

import { TunnelsView } from '@/domains/network/tunnels'
import { useProviderRouteId } from '@/domains/network/provider/use-provider-usage'

/** The tunnels of one provider. The provider layout above draws the header and the tabs. */
export default function ProviderTunnelsPage() {
    return <TunnelsView providerId={useProviderRouteId()} />
}
