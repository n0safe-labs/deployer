import { safe } from '@orpc/client'
import { headers } from 'next/headers'
import { redirect, unstable_rethrow } from 'next/navigation'

import { PublicShell } from '@/components/public/PublicShell'
import { setupEndpoints } from '@/domains/setup/endpoints'
import { getErrorMessage } from '@/lib/orpc/typed-errors'
import { AuthSignin, Setup } from '@/routes'

import { SetupComplete } from './_component/SetupComplete'
import { setupOriginFromHost } from './_lib/setup-host'

import type { Metadata } from 'next'

// ONE setup host. The wizard (and its preflight, its draft and its trigger) is
// served by `apps/setup` on `setup.<host>`; this route is the web app's side of
// the same install: a redirect while setup is needed, and the evidence report a
// bookmarked `/setup` renders once the node is configured. Mounting a second
// wizard here is what wave-3/30 §3.1 deletes.

export default Setup.Route(async ({ searchParams }) => {
    const [error, data] = await safe(setupEndpoints.getState.call())

    if (error !== null) {
        return (
            <PublicShell
                eyebrow="Deployer · Setup"
                title="Setup status unavailable"
                description="The web console could not read whether this host is configured. Nothing was changed."
                footer="Setup itself runs on the address the installer printed."
            >
                <p className="text-destructive text-sm" role="alert">
                    {getErrorMessage(error, 'Unknown error')}
                </p>
                <a
                    href="/setup"
                    className="text-sm underline underline-offset-4"
                >
                    Check again
                </a>
            </PublicShell>
        )
    }

    if (!data.needsSetup) {
        return <SetupReport />
    }

    // Setup is needed: hand the operator to the single setup host, carrying the
    // claim and the post-setup target the installer's link already contained.
    const origin = await setupHostOrigin()
    if (origin === null) {
        return (
            <PublicShell
                eyebrow="Deployer · Setup"
                title="This host needs the setup link"
                description="Setup is served from the address the installer printed, and this console was opened on a host it cannot derive that address from."
                footer="Nothing on this host has been changed by this page."
            >
                <p className="text-sm">
                    Open the URL the installer printed — it looks like{' '}
                    <code className="font-mono text-xs">
                        https://setup.example.com/?claim=…
                    </code>{' '}
                    — or reopen the installer output to copy it again.
                </p>
                <AuthSignin.Link className="text-sm underline underline-offset-4">
                    Go to sign in
                </AuthSignin.Link>
            </PublicShell>
        )
    }

    const destination = new URL(origin)
    if (searchParams.claim !== undefined) {
        destination.searchParams.set('claim', searchParams.claim)
    }
    if (searchParams.redirectTo !== undefined) {
        destination.searchParams.set('redirectTo', searchParams.redirectTo)
    }
    redirect(destination.toString())
})

/**
 * The installation's facts, read here so the report can name what it could not
 * check instead of leaving a blank row (wave-3/30 §2.2 F5).
 */
async function SetupReport() {
    const [nodeError, node] = await safe(setupEndpoints.getNodeStatus.call())
    const [destinationError, destination] = await safe(
        setupEndpoints.getPostSetupDestination.call()
    )

    return (
        <PublicShell
            eyebrow="Deployer · Setup"
            title="Setup report"
            description="This node is configured. What it has, and whether it answers, is checked here — from the cluster ingress and from this browser."
            width="report"
            footer="This report is the only place setup success is claimed."
        >
            <SetupComplete
                destination={
                    destination ?? null
                }
                node={
                    nodeError === null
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
        </PublicShell>
    )
}

/**
 * The request's own host, so the setup address is derived from the one the
 * browser really reached. `headers()` is a dynamic API; a prerender bail-out is
 * re-thrown untouched (the route cannot be static — it asks the API anyway).
 */
async function setupHostOrigin(): Promise<string | null> {
    try {
        const requestHeaders = await headers()
        return setupOriginFromHost(
            requestHeaders.get('x-forwarded-host') ??
                requestHeaders.get('host'),
            requestHeaders.get('x-forwarded-proto')
        )
    } catch (error) {
        unstable_rethrow(error)
        return null
    }
}

export const metadata: Metadata = {
    title: 'Setup',
    description: 'Setup status and report for this install',
}
