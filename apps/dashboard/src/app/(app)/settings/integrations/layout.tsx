'use client'

import { usePathname } from 'next/navigation'

import {
    Breadcrumbs,
    PageFrame,
    PageHeader,
    SectionTabs,
} from '@deployer/ui/dashboard'

import { AppLink } from '@/lib/nav/app-link'

import type { ReactNode } from 'react'
import {
    Settings,
    SettingsIntegrationsChatops,
    SettingsIntegrationsDeliveries,
    SettingsIntegrationsGit,
    SettingsIntegrationsNotifications,
    SettingsIntegrationsWebhooks,
} from '@/routes'

const TABS = [
    { href: SettingsIntegrationsGit(), label: 'Git connections', exact: true },
    { href: SettingsIntegrationsNotifications(), label: 'Notifications' },
    { href: SettingsIntegrationsChatops(), label: 'ChatOps' },
    { href: SettingsIntegrationsWebhooks(), label: 'Webhooks' },
    { href: SettingsIntegrationsDeliveries(), label: 'Delivery log' },
] as const

export default function IntegrationsLayout({
    children,
}: {
    children: ReactNode
}) {
    const pathname = usePathname()
    return (
        <PageFrame>
            <PageHeader
                title="Integrations"
                description="Connect git providers, choose where alerts go, and check what the platform sent."
                breadcrumbs={
                    <Breadcrumbs
                        link={AppLink}
                        items={[
                            { label: 'Settings', href: Settings() },
                            { label: 'Integrations' },
                        ]}
                    />
                }
            />
            <SectionTabs
                label="Integrations"
                current={pathname}
                link={AppLink}
                items={TABS}
            />
            {children}
        </PageFrame>
    )
}
