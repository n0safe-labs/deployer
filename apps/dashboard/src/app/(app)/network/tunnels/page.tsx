import { redirect } from 'next/navigation'
import { NetworkProviders } from '@/routes'

/** Tunnels moved into the provider accounts: they are a tab of each account that can run them. */
export default function TunnelsRedirect(): never {
    redirect(NetworkProviders())
}
