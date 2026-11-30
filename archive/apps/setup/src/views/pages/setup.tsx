'use client'

import { QueryClientProvider } from '@tanstack/react-query'
import { useEffect } from 'react'

// ONE wizard implementation, shared by the API and the web app. This page only
// supplies the API's data access (the adapter) and the welcome/preflight screen,
// which reads the claim the operator arrived with.
import { SetupShell } from '@/views/components/setup-shell'
import { SetupWelcome } from '@/views/components/setup-welcome'
import { viewQueryClient } from '@/views/lib/query-client'
import { resolvePostSetupRedirect } from '@/views/setup-adapters/redirect-target'

import type { PageProps } from '@nestjs-ssr/react'

/**
 * The setup page, served by the API itself.
 *
 * WHY IT LIVES HERE: setup is the only phase where no web app is guaranteed to
 * exist — `platform-managed-web` is activated THROUGH setup, so it can never be
 * the surface that runs it. Serving onboarding from the API removes that
 * circular dependency: the API is already listening on the entry port before
 * setup, so the wizard is reachable no matter what the web app is doing.
 *
 * CONSEQUENCE (deliberate): the web app no longer renders `/setup` at all. It
 * only ever shows the dashboard, once setup has activated it. Users are handed
 * over at the final wizard step.
 */
export interface SetupViewProps {
    /** False when setup already completed — the page then hands the operator to
     *  the web app rather than re-running onboarding. */
    needsSetup: boolean
}

export default function SetupView({ needsSetup }: PageProps<SetupViewProps>) {
    // Setup already done: this page has nothing to do. Send the operator to the
    // TARGETED web app (the dashboard), not the API's own console — the whole
    // point of the hand-off is that the API surface is not where they work.
    useEffect(() => {
        if (!needsSetup) {
            window.location.assign(resolvePostSetupRedirect())
        }
    }, [needsSetup])

    if (!needsSetup) {
        return (
            <SetupShell>
                <div className="flex min-h-[60dvh] items-center justify-center">
                    <p className="text-sm text-muted-foreground">
                        Setup is complete — opening the dashboard…
                    </p>
                </div>
            </SetupShell>
        )
    }

    return (
        <SetupShell>
            <div className="flex min-h-0 w-full flex-1 flex-col">
                {/* The preflight screen asks React Query BEFORE the wizard mounts
                    its own provider, so this page has to own one too — otherwise
                    the SSR render has no client and the page 500s. */}
                <QueryClientProvider client={viewQueryClient}>
                    <SetupWelcome />
                </QueryClientProvider>
            </div>
        </SetupShell>
    )
}
