'use client'

import { useProviderRouteId } from '@/domains/network/provider/hooks/use-provider-usage'
import { TunnelsView } from '@/domains/network/tunnels/components/tunnels'

/** The tunnels of one provider. The provider layout above draws the header and the tabs. */
export default function ProviderTunnelsPage() {
    return <TunnelsView providerId={useProviderRouteId()} />
}
