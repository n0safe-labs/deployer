'use client'

import { usePathname } from 'next/navigation'

import { PageFrame, PageHeader, SectionTabs } from '@deployer/ui/dashboard'

import { useActiveOrganization } from '@/domains/organizations/hooks'
import { AppLink } from '@/lib/nav/app-link'

import type { ReactNode } from 'react'
import {
    Organizations,
    OrganizationsInvitations,
    OrganizationsMembers,
    OrganizationsSettings,
} from '@/routes'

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
                    { href: Organizations(), label: 'Overview', exact: true },
                    {
                        href: OrganizationsMembers(),
                        label: 'Members',
                        count: active?.memberCount ?? undefined,
                    },
                    { href: OrganizationsInvitations(), label: 'Invitations' },
                    { href: OrganizationsSettings(), label: 'Settings' },
                ]}
            />
            {children}
        </PageFrame>
    )
}
