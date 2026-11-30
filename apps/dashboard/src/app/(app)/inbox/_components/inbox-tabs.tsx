'use client'

import { usePathname } from 'next/navigation'

import { AppLink } from '@/lib/app-link'

import { SectionTabs } from '@deployer/ui/dashboard'

/** The two views of the inbox section: the queue of rows, and the incident ledger. */
export function InboxTabs() {
    const pathname = usePathname()
    return (
        <SectionTabs
            label="Inbox"
            current={pathname}
            link={AppLink}
            items={[
                { href: '/inbox', label: 'Inbox', exact: true },
                { href: '/inbox/incidents', label: 'Incidents' },
            ]}
        />
    )
}
