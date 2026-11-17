import { redirect } from 'next/navigation'

import { getSessionFromCookie } from '@/lib/auth/cookie-session'
import { AuthDashboard, AuthSignin } from '@/routes'

/**
 * `/` is a router, not a page: a signed-in operator belongs in the console,
 * everyone else at sign-in. It renders no UI.
 */
export default async function Page(): Promise<null> {
    const session = await getSessionFromCookie()
    redirect(session === null ? AuthSignin() : AuthDashboard())
    return null
}
