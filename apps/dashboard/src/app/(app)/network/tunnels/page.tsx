import { redirect } from 'next/navigation'

import { PROVIDERS_HREF } from '@/domains/network/provider-model'

/** Tunnels moved into the provider accounts: they are a tab of each account that can run them. */
export default function TunnelsRedirect(): never {
    redirect(PROVIDERS_HREF)
}
