'use client'

import { usePathname } from 'next/navigation'

import { SectionTabs } from '@deployer/ui/dashboard'

import { AppLink } from '@/lib/nav/app-link'

import { SETTINGS_AREAS } from './settings-areas'

import type { ReactNode } from 'react'
import { Settings } from '@/routes'

/**
 * The Settings section's sub-navigation. It is derived from `settings-areas.ts`,
 * the same list the overview renders, so the tabs and the index cannot list
 * different areas or disagree about their order.
 */
export default function SettingsLayout({ children }: { children: ReactNode }) {
    const pathname = usePathname()
    return (
        <div className="flex flex-col gap-6">
            <SectionTabs
                label="Settings"
                current={pathname}
                link={AppLink}
                items={[
                    { href: Settings(), label: 'Overview', exact: true },
                    ...SETTINGS_AREAS.map((area) => ({
                        href: area.href,
                        label: area.title,
                    })),
                ]}
            />
            {children}
        </div>
    )
}
