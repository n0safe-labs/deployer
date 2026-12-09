'use client'

import { usePathname } from 'next/navigation'

import { SectionTabs } from '@deployer/ui/dashboard'

import { AppLink } from '@/lib/app-link'

import type { ReactNode } from 'react'

const TABS = [
    { href: '/settings', label: 'Overview', exact: true },
    { href: '/settings/company', label: 'Company defaults' },
    { href: '/settings/account', label: 'Account' },
    { href: '/settings/notifications', label: 'Notifications' },
    { href: '/settings/preferences', label: 'Preferences' },
    { href: '/settings/node', label: 'Console node' },
    { href: '/settings/build-servers', label: 'Build servers' },
    { href: '/settings/secrets', label: 'Secrets' },
    { href: '/settings/secrets/providers', label: 'Secrets providers' },
    { href: '/settings/webhooks', label: 'Webhooks' },
    { href: '/settings/integrations', label: 'Integrations' },
    { href: '/settings/registries', label: 'Registries' },
    { href: '/settings/alerts', label: 'Alerts & incidents' },
    { href: '/settings/status-page', label: 'Status page' },
    { href: '/settings/usage', label: 'Usage' },
    { href: '/settings/usage/billing', label: 'Billing' },
    { href: '/settings/metering', label: 'Metering & quotas' },
] as const

/**
 * The Settings section's sub-navigation, in the same order as the overview: the company, you,
 * then the platform. It wraps every page under `/settings`, including Integrations (owned by
 * its own slice), so the areas read as one section.
 */
export default function SettingsLayout({ children }: { children: ReactNode }) {
    const pathname = usePathname()
    return (
        <div className="flex flex-col gap-6">
            <SectionTabs
                label="Settings"
                current={pathname}
                link={AppLink}
                items={TABS}
            />
            {children}
        </div>
    )
}
