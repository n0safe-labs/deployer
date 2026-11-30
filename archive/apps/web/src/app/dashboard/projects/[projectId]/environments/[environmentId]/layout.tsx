import { RequiresDesktop } from '@/components/dashboard'
import { pageMetadata } from '@/lib/page-metadata'

import type { ReactNode } from 'react'

/**
 * The environment editor is desktop-only (wave-4/39 §3.1).
 *
 * Six authoring sections (identity, deployment, rules, variables, services,
 * danger) share a sticky save bar and a dirty guard, and the variables are
 * typed as a table. The ledger at `…/environments` stays readable on a phone;
 * only the editor is refused.
 */
export const metadata = pageMetadata(
    'Environment',
    'The environment settings that need a desktop to change'
)

export default function EnvironmentEditorLayout({
    children,
}: {
    children: ReactNode
}) {
    return (
        <RequiresDesktop
            eyebrow="Environment"
            title="The environment editor needs a desktop"
            reason="Identity, rules, variables, services and deletion are one long form with a save bar that must stay reachable while you type. The environment ledger is readable on a phone; its editor is not."
        >
            {children}
        </RequiresDesktop>
    )
}
