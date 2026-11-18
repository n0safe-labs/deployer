import { Button } from '@n0safe-labs/ui/components/shadcn/button'

import { PublicShell } from '@/components/public/PublicShell'
import { getSessionFromCookie } from '@/lib/auth/cookie-session'
import { AuthDashboard, AuthSignin } from '@/routes'


import type { Metadata } from 'next'

export const metadata: Metadata = {
    title: 'Not found',
    description: 'This address does not exist on this install',
}

/**
 * One 404 for both audiences (wave-3/32 §2, AUDIT D7): a signed-in operator is
 * offered the console, a stranger the sign-in gate. Neither is told to sign in
 * when they already hold a session, and `Home` — a route that no longer exists —
 * is gone.
 */
export default async function NotFound() {
    const session = await getSessionFromCookie()
    const signedIn = session !== null

    return (
        <PublicShell
            eyebrow="Deployer"
            title="Page not found"
            description={
                signedIn
                    ? 'This address does not exist on this install, or it moved. The console is one click away.'
                    : 'This address does not exist on this install, or it moved. Sign in to reach the console.'
            }
            actions={
                <Button asChild size="sm">
                    {signedIn ? (
                        <AuthDashboard.Link>Open the command center</AuthDashboard.Link>
                    ) : (
                        <AuthSignin.Link>Sign in</AuthSignin.Link>
                    )}
                </Button>
            }
            footer="Check the link you followed. A wrong address never changes anything on the host."
        />
    )
}
