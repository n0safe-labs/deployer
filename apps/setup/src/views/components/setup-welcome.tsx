'use client'

import { useEffect, useState } from 'react'

import { SetupWizard } from '@deployer/ui/components/setup/setup-wizard'

import { adoptSetupClaim } from '@/views/lib/claim'
import {
    clearSetupDraft,
    readSetupDraft,
    type SetupDraft,
} from '@/views/lib/draft'
import { getErrorMessage } from '@/views/lib/errors'
import { setupApi } from '@/views/setup-adapters/api'
import { useSetupPreflight } from '@/views/setup-adapters/hooks'

import { PreflightList } from './preflight-list'

/**
 * The setup host's welcome screen: the preflight list, then the wizard once the
 * node is ready.
 *
 * The claim token arrives in the URL the installer printed, is adopted ONCE into
 * `sessionStorage` (and taken out of the address bar), and a link plugin attaches
 * it to every setup call afterwards — so a reload, or the wizard's own reconnect
 * across the ingress swap, keeps working.
 *
 * The wizard is NOT mounted while a required check fails: the last step installs
 * software, and "try it anyway" is how an operator ends up with a half-written
 * node. `ready: false` is data, not an error.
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

    const { data, error, refetch } = useSetupPreflight()

    // Read after mount: `sessionStorage` is invisible to the server, and
    // rendering the draft during hydration would mismatch the server's markup.
    const [draft, setDraft] = useState<SetupDraft | null>(null)
    useEffect(() => {
        setDraft(readSetupDraft())
    }, [])

    if (error !== null && error !== undefined) {
        return (
            <p
                role="alert"
                className="text-muted-foreground rounded-md border border-dashed p-4 text-sm"
            >
                Could not check this host:{' '}
                {getErrorMessage(error, 'unknown error')}. Setup stays closed
                until the checks answer.
                {claim === null
                    ? ' Open the setup URL printed by the installer — it carries the claim token this page needs.'
                    : null}
            </p>
        )
    }

    if (data === undefined) {
        return (
            <p className="text-muted-foreground text-sm">Checking this host…</p>
        )
    }

    return (
        <div className="space-y-8">
            <PreflightList report={data} />
            {draft === null ? null : (
                <p className="text-muted-foreground flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span>{describeDraft(draft)} — the password is asked again.</span>
                    <button
                        type="button"
                        className="hover:text-foreground transition-colors"
                        onClick={() => {
                            clearSetupDraft()
                            setDraft(null)
                        }}
                    >
                        Discard draft
                    </button>
                </p>
            )}
            {data.ready ? (
                <SetupWizard api={setupApi} />
            ) : (
                <button
                    type="button"
                    className="text-muted-foreground hover:text-foreground text-sm underline-offset-4 transition-colors hover:underline"
                    onClick={() => {
                        void refetch()
                    }}
                >
                    Fix the blocking rows above, then re-check this host.
                </button>
            )}
        </div>
    )
}

/** One honest sentence about what the draft holds — never a secret. */
function describeDraft(draft: SetupDraft): string {
    const parts = [
        draft.strategy === 'local'
            ? 'Local install'
            : 'Join an existing cluster',
    ]
    if (draft.database) {
        parts.push(
            draft.database.mode === 'managed'
                ? 'managed database'
                : `database ${draft.database.host}`
        )
    }
    if (draft.cluster) parts.push(`role ${draft.cluster.policy}`)
    if (draft.adminEmail) parts.push(draft.adminEmail)
    return `Draft from earlier in this tab: ${parts.join(' · ')}`
}
