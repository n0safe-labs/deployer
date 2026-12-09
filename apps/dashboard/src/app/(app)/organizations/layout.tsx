'use client'

import { usePathname } from 'next/navigation'

import {
    PageFrame,
    PageHeader,
    SectionTabs,
} from '@deployer/ui/dashboard'

import { useActiveOrganization } from '@/domains/organizations/hooks'
import { AppLink } from '@/lib/app-link'

import type { ReactNode } from 'react'

/**
 * Organizations: one header and one set of tabs for the section's four screens.
 *
 * The pages live at `/organizations/*`, not under Settings: tenancy is a scope every screen
 * works in, not a preference of the platform.
 */
export default function OrganizationsLayout({
    children,
}: {
    children: ReactNode
}) {
    const pathname = usePathname()
    const { active } = useActiveOrganization()
    const base = '/organizations'

    return (
        <PageFrame>
            <PageHeader
                title="Organizations"
                description="The tenant this console works in, who belongs to it, and the invitations you have sent."
            />
            <SectionTabs
                label="Organizations"
                current={pathname}
                link={AppLink}
                items={[
                    { href: base, label: 'Overview', exact: true },
                    {
                        href: `${base}/members`,
                        label: 'Members',
                        count: active?.memberCount ?? undefined,
                    },
                    { href: `${base}/invitations`, label: 'Invitations' },
                    { href: `${base}/settings`, label: 'Settings' },
                ]}
            />
            {children}
        </PageFrame>
    )
}
