'use client'

import {
    ActiveSessionsCard,
    ApiKeysCard,
    ConnectedAccountsCard,
} from '@/components/account/security-cards'
import { PageHeader } from '@/components/dashboard'

/**
 * Settings → Account → Sessions & tokens.
 *
 * Three questions in one place, each answered by the records that own it:
 * which devices hold a session, which keys can authenticate as this account,
 * and which external identities are linked to it.
 */
export function SessionsView() {
    return (
        <div className="space-y-6">
            <PageHeader
                eyebrow="Settings · Account"
                title="Sessions & tokens"
                description="Every device that can reach this account, the keys the CLI, scripts and CI use, and the identity providers linked to it."
            />

            <ActiveSessionsCard />

            <ApiKeysCard />

            <ConnectedAccountsCard />
        </div>
    )
}
