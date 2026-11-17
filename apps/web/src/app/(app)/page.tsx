import { redirect } from 'next/navigation'

import { getSessionFromCookie } from '@/lib/auth/cookie-session'
import { AuthDashboard, AuthSignin, Home } from '@/routes'

import type { Metadata } from 'next'

/**
 * `/` is a router, not a page (proposal 49, #11-04): a signed-in operator
 * belongs in the console, everyone else at sign-in. It renders no UI.
 */
async function Page(): Promise<null> {
    const session = await getSessionFromCookie()
    redirect(session === null ? AuthSignin() : AuthDashboard())
    return null
}

export default Home.Route(Page)

export const metadata: Metadata = {
    // `absolute` opts out of the root template (`%s · Deployer`), which would
    // otherwise render the product name twice.
    title: { absolute: 'Deployer' },
    description: 'Private, self-hosted deployment console',
}
