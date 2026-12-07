'use client'

import { usePathname } from 'next/navigation'

import { SectionTabs } from '@deployer/ui/dashboard'

import { AppLink } from '@/lib/app-link'

/** The three views of the Releases section. Each has its own URL, so each is a tab. */
export function ReleasesTabs({
    pendingApprovals,
}: {
    pendingApprovals?: number | undefined
}) {
    const pathname = usePathname()
    return (
        <SectionTabs
            label="Releases"
            current={pathname}
            link={AppLink}
            items={[
                {
                    href: '/releases',
                    label: 'Releases',
                    exact: true,
                    ...(pendingApprovals === undefined || pendingApprovals === 0
                        ? {}
                        : { count: pendingApprovals }),
                },
                { href: '/releases/queue', label: 'Queue' },
                { href: '/releases/previews', label: 'Previews' },
                { href: '/releases/insights', label: 'Insights' },
            ]}
        />
    )
}
