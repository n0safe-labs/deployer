/* eslint-disable @typescript-eslint/no-unnecessary-condition */
'use client'

import { UserPlus } from 'lucide-react'
import { useRouter } from 'next/navigation'
import React from 'react'

import { Spinner } from '@n0safe-labs/ui/components/atomics/atoms/Icon'
import {
    Card,
    CardContent,
    CardDescription,
    CardHeader,
} from '@n0safe-labs/ui/components/shadcn/card'

import { useSetupState } from '@/domains/setup/hooks'
import { setupDestinationUrl } from '@/lib/setup-url'
import { AuthSignup, AuthSignin } from '@/routes'

/**
 * Sign-up page (`/auth/signup`).
 *
 * The auth server runs with `emailAndPassword.disableSignUp: true`: an account
 * exists only because the setup wizard made the first one, an administrator
 * created it, or an invitation provisioned it. This route is kept as a landing
 * page for old links and says exactly that instead of rendering a form whose
 * submit could only ever fail.
 */
export default AuthSignup.Route(({ searchParams }) => {
    const router = useRouter()
    const setupStatus = useSetupState()

    React.useEffect(() => {
        if (setupStatus.data?.needsSetup) {
            // Same-deployment route: the web app serves its own /setup, so a
            // normal same-origin navigation is correct.
            router.replace(
                setupDestinationUrl({
                    redirectTo:
                        searchParams.redirectTo ?? searchParams.callbackUrl,
                })
            )
        }
    }, [
        setupStatus.data,
        router,
        searchParams.callbackUrl,
        searchParams.redirectTo,
    ])

    if (setupStatus.data?.needsSetup) {
        return (
            <div className="flex flex-1 items-center justify-center">
                <div className="text-muted-foreground flex items-center gap-2 text-sm">
                    <Spinner /> Redirecting to setup...
                </div>
            </div>
        )
    }

    return (
        <div className="flex flex-1 items-center justify-center">
            <Card className="w-full max-w-md text-center">
                <CardHeader className="space-y-4">
                    <div className="flex justify-center">
                        <div className="bg-primary/10 rounded-full p-3">
                            <UserPlus className="text-primary h-8 w-8" />
                        </div>
                    </div>
                    <div>
                        <h1 className="text-2xl font-bold">
                            Sign-up is closed
                        </h1>
                        <CardDescription className="text-base">
                            Accounts on this server are created by an
                            administrator or through an invitation. Ask yours
                            for an invitation, then sign in.
                        </CardDescription>
                    </div>
                </CardHeader>
                <CardContent>
                    <AuthSignin.Link
                        search={{
                            redirectTo: searchParams.redirectTo,
                            callbackUrl: searchParams.callbackUrl,
                        }}
                        className="text-primary text-sm hover:underline"
                    >
                        Back to sign in
                    </AuthSignin.Link>
                </CardContent>
            </Card>
        </div>
    )
})
