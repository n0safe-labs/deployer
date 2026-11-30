'use client'

import { useEffect, useState } from 'react'

import { adoptSetupClaim } from '@/views/lib/claim'
import {
    clearSetupDraft,
    readSetupDraft,
    type SetupDraft,
} from '@/views/lib/draft'
import { setupApi } from '@/views/setup-adapters/api'
import { useSetupPreflight } from '@/views/setup-adapters/hooks'
import { SetupFlow } from '@/views/wizard/setup-flow'

/**
 * The setup page's entry: adopt the installer's claim link, read what an earlier
 * attempt in this tab saved, start the host checks, and hand all of it to
 * `SetupFlow`, which decides what to show (loading, done, running, or the wizard).
 *
 * The claim token arrives in the URL the installer printed, is adopted ONCE into
 * `sessionStorage` (and taken out of the address bar), and a link plugin attaches
 * it to every setup call afterwards, so a reload, or a reconnect across the
 * ingress swap, keeps working.
 */
export function SetupWelcome() {
    // Lazy initialiser: runs once, client-side, DURING render — before the
    // preflight query's effect — so the first request already carries a claim
    // adopted from `?claim=`. On the server it is `null` and no markup depends on
    // it, so the hydration pass still matches.
    const [claim] = useState<string | null>(() =>
        typeof window === 'undefined'
            ? null
            : adoptSetupClaim(window.location.search)
    )

    const preflight = useSetupPreflight()

    // Read after mount: `sessionStorage` is invisible to the server, and using it
    // during hydration would mismatch the server's markup.
    const [saved, setSaved] = useState<SetupDraft | null>(null)
    useEffect(() => {
        setSaved(readSetupDraft())
    }, [])

    return (
        <SetupFlow
            api={setupApi}
            preflight={preflight}
            claimMissing={claim === null}
            saved={saved}
            onDiscardSaved={() => {
                clearSetupDraft()
                setSaved(null)
            }}
        />
    )
}
