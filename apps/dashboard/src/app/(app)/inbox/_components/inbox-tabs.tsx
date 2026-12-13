'use client'

import { usePathname } from 'next/navigation'

import { SectionTabs } from '@deployer/ui/dashboard'

import { AppLink } from '@/lib/nav/app-link'
import { Inbox, InboxIncidents } from '@/routes'

/** The two views of the inbox section: the queue of rows, and the incident ledger. */
export function InboxTabs() {
    const pathname = usePathname()
    return (
        <SectionTabs
            label="Inbox"
            current={pathname}
            link={AppLink}
            items={[
                { href: Inbox(), label: 'Inbox', exact: true },
                { href: InboxIncidents(), label: 'Incidents' },
            ]}
        />
    )
}
