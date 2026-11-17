import { safe } from '@orpc/client'
import { redirect } from 'next/navigation'
import React from 'react'

import { setupEndpoints } from '@/domains/setup/endpoints'
import { getErrorMessage } from '@/lib/orpc/typed-errors'
import { Setup, AuthSignin } from '@/routes'

// ONE wizard implementation, shared with the API's own setup page. This page
// only supplies the web app's data access (the adapter) and the welcome
// preflight, which reads the claim the operator arrived with.

import { ErrorScreen } from './_component/ErrorScreen'
import { SetupWelcome } from './_component/SetupWelcome'

import type { Metadata } from 'next'

export default Setup.Route(async ({ searchParams }) => {
    const [error, data] = await safe(setupEndpoints.getState.call())

    if (error !== null) {
        return <ErrorScreen message={getErrorMessage(error, 'Unknown error')} />
    }

    if (!data.needsSetup) {
        return redirect(
            AuthSignin(
                {},
                {
                    redirectTo:
                        searchParams.redirectTo ?? searchParams.callbackUrl,
                }
            )
        )
    }

    // The preflight and the wizard live in one client component: both need the
    // claim token, which only the browser can read from `?claim=` /
    // `sessionStorage`. The server still answers whether setup is needed.
    return (
        <main className="flex min-h-screen items-center justify-center p-4">
            <div className="w-full max-w-2xl">
                <SetupWelcome />
            </div>
        </main>
    )
})

export const metadata: Metadata = {
    title: 'Setup',
    description: 'Initial platform setup',
}
