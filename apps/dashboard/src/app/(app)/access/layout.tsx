'use client'

import { usePathname } from 'next/navigation'

import { useAccessOverview } from '@/domains/access/hooks'
import { AppLink } from '@/lib/app-link'

import {
    NotChecked,
    PageFrame,
    PageHeader,
    SectionTabs,
} from '@deployer/ui/dashboard'

import type { ReactNode } from 'react'

/**
 * Access: one header and one set of tabs for the section's lists. A person's page has its own
 * header (one `h1` per page), so it renders without this frame.
 */
export default function AccessLayout({ children }: { children: ReactNode }) {
    const pathname = usePathname()
    const overview = useAccessOverview()
    if (/^\/access\/users\/[^/]+/.test(pathname)) return <>{children}</>

    const counts = overview.data?.counts
    const base = '/access'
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
                    { href: base, label: 'Overview', exact: true },
                    {
                        href: `${base}/users`,
                        label: 'People',
                        count: counts?.accounts ?? undefined,
                    },
                    {
                        href: `${base}/invitations`,
                        label: 'Invitations',
                        count: counts?.pendingInvitations ?? undefined,
                    },
                    {
                        href: `${base}/roles`,
                        label: 'Roles',
                        count: counts?.platformRoles ?? undefined,
                    },
                    { href: `${base}/review`, label: 'Access review' },
                    { href: `${base}/keys`, label: 'API keys' },
                    { href: `${base}/audit`, label: 'Audit log' },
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
