import { redirect } from 'next/navigation'

import { PROVIDERS_HREF } from '@/domains/network/provider-model'

/** DNS moved into the provider accounts: zones and records are a tab of each account. */
export default function DnsRedirect(): never {
    redirect(PROVIDERS_HREF)
}
