'use client'

import { usePathname } from 'next/navigation'

import {
    NotChecked,
    PageFrame,
    PageHeader,
    SectionTabs,
} from '@deployer/ui/dashboard'

import { useAccessOverview } from '@/domains/access/hooks'
import { AppLink } from '@/lib/nav/app-link'

import type { ReactNode } from 'react'
import {
    Access,
    AccessAudit,
    AccessInvitations,
    AccessKeys,
    AccessReview,
    AccessRoles,
    AccessUsers,
} from '@/routes'

/**
 * Access: one header and one set of tabs for the section's lists. A person's page has its own
 * header (one `h1` per page), so it renders without this frame.
 */
export default function AccessLayout({ children }: { children: ReactNode }) {
    const pathname = usePathname()
    const overview = useAccessOverview()
    if (/^\/access\/users\/[^/]+/.test(pathname)) return <>{children}</>

    const counts = overview.data?.counts
    return (
        <PageFrame>
            <PageHeader
                title="Access"
                description="Who can sign in, what each role allows, which invitations and API keys exist, and what the audit log recorded."
            />
            <SectionTabs
                label="Access"
                current={pathname}
                link={AppLink}
                items={[
                    { href: Access(), label: 'Overview', exact: true },
                    {
                        href: AccessUsers(),
                        label: 'People',
                        count: counts?.accounts ?? undefined,
                    },
                    {
                        href: AccessInvitations(),
                        label: 'Invitations',
                        count: counts?.pendingInvitations ?? undefined,
                    },
                    {
                        href: AccessRoles(),
                        label: 'Roles',
                        count: counts?.platformRoles ?? undefined,
                    },
                    { href: AccessReview(), label: 'Access review' },
                    { href: AccessKeys(), label: 'API keys' },
                    { href: AccessAudit(), label: 'Audit log' },
                ]}
            />
            {overview.data && overview.data.notChecked.length > 0 ? (
                <NotChecked
                    sources={overview.data.notChecked}
                    onRetry={() => void overview.refetch()}
                />
            ) : null}
            {children}
        </PageFrame>
    )
}
