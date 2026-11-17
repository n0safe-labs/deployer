'use client'

import { useState } from 'react'

import { SetupWizard } from '@deployer/ui/components/setup/setup-wizard'

import { setupApi } from '@/domains/setup/api'
import { adoptSetupClaim } from '@/domains/setup/claim'
import { useSetupPreflight } from '@/domains/setup/hooks'
import { getErrorMessage } from '@/lib/orpc/typed-errors'

import { PreflightList } from './PreflightList'

/**
 * The welcome screen: the preflight list, then the wizard once the host is ready.
 *
 * Client-side on purpose. The claim token arrives in `?claim=…`, is moved to
 * `sessionStorage`, and every preflight call carries it — so a reload after the
 * first visit still answers without the token returning to the address bar.
 * A server-side fetch could not see the stored token and would show "could not
 * check" on every reload of an otherwise healthy host.
 */
export function SetupWelcome() {
    // Lazy initialiser: runs once, client-side, before the query mounts, so the
    // first request already carries a claim adopted from the URL. On the server
    // it is `null` and the "checking" placeholder matches the hydration pass.
    const [claim] = useState<string | null>(() =>
        typeof window === 'undefined'
            ? null
            : adoptSetupClaim(window.location.search)
    )

    const { data, error } = useSetupPreflight({ claim })

    if (error !== null && error !== undefined) {
        return (
            <p
                role="alert"
                className="rounded-md border border-dashed p-4 text-sm text-muted-foreground"
            >
                Could not check this host:{' '}
                {getErrorMessage(error, 'unknown error')}. Setup stays closed
                until the checks answer.
            </p>
        )
    }

    if (data === undefined) {
        return (
            <p className="text-sm text-muted-foreground">
                Checking this host…
            </p>
        )
    }

    return (
        <div className="space-y-8">
            <PreflightList report={data} />
            {data.ready ? (
                <SetupWizard api={setupApi} />
            ) : (
                <p className="text-sm text-muted-foreground">
                    Fix the blocking rows above, then reload this page.
                </p>
            )}
        </div>
    )
}
