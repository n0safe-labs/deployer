'use client'

import { usePathname } from 'next/navigation'

import { SectionTabs } from '@deployer/ui/dashboard'

import { AppLink } from '@/lib/nav/app-link'
import {
    Releases,
    ReleasesInsights,
    ReleasesPreviews,
    ReleasesQueue,
    ReleasesSets,
} from '@/routes'

/** The three views of the Releases section. Each has its own URL, so each is a tab. */
export function ReleasesTabs({
    pendingApprovals,
}: {
    pendingApprovals?: number | undefined
}) {
    const pathname = usePathname()
    return (
        <SectionTabs
            label="Deployments"
            current={pathname}
            link={AppLink}
            items={[
                {
                    href: Releases(),
                    label: 'Deployments',
                    exact: true,
                    ...(pendingApprovals === undefined || pendingApprovals === 0
                        ? {}
                        : { count: pendingApprovals }),
                },
                { href: ReleasesSets(), label: 'Release sets' },
                { href: ReleasesQueue(), label: 'Queue' },
                { href: ReleasesPreviews(), label: 'Previews' },
                { href: ReleasesInsights(), label: 'Insights' },
            ]}
        />
    )
}
