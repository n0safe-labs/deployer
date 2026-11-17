import { safe } from '@orpc/client'
import React from 'react'

import { setupEndpoints } from '@/domains/setup/endpoints'
import { getErrorMessage } from '@/lib/orpc/typed-errors'
import { Setup } from '@/routes'

// ONE wizard implementation, shared with the API's own setup page. This page
// only supplies the web app's data access (the adapter), the welcome preflight
// (which reads the claim the operator arrived with), and the completion report
// a bookmarked `/setup` renders once the node is configured.

import { ErrorScreen } from './_component/ErrorScreen'
import { SetupComplete } from './_component/SetupComplete'
import { SetupWelcome } from './_component/SetupWelcome'

import type { Metadata } from 'next'

export default Setup.Route(async () => {
    const [error, data] = await safe(setupEndpoints.getState.call())

    if (error !== null) {
        return <ErrorScreen message={getErrorMessage(error, 'Unknown error')} />
    }

    // Setup already done: this URL is a bookmark, or the second operator. Say
    // what the install HAS and whether it answers — sending them straight to the
    // sign-in form was a claim nobody had verified.
    if (!data.needsSetup) {
        const [nodeError, node] = await safe(
            setupEndpoints.getNodeStatus.call()
        )
        const [destinationError, destination] = await safe(
            setupEndpoints.getPostSetupDestination.call()
        )

        return (
            <main className="flex min-h-screen items-center justify-center p-4">
                <div className="w-full max-w-2xl">
                    <SetupComplete
                        destination={
                            destinationError === null && destination !== undefined
                                ? destination
                                : null
                        }
                        node={
                            nodeError === null && node !== undefined
                                ? {
                                      strategy: node.strategy,
                                      configuredAt:
                                          node.configuredAt === null
                                              ? null
                                              : new Date(
                                                    node.configuredAt
                                                ).toISOString(),
                                  }
                                : null
                        }
                        couldNotCheck={[
                            ...(nodeError === null
                                ? []
                                : [
                                      `Could not read the node config: ${getErrorMessage(nodeError)}`,
                                  ]),
                            ...(destinationError === null
                                ? []
                                : [
                                      `Could not read the post-setup destination: ${getErrorMessage(destinationError)}`,
                                  ]),
                        ]}
                    />
                </div>
            </main>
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
