'use client'

import { usePathname } from 'next/navigation'

import {
    Breadcrumbs,
    PageFrame,
    PageHeader,
    SectionTabs,
} from '@deployer/ui/dashboard'

import { AppLink } from '@/lib/app-link'

import type { ReactNode } from 'react'

const TABS = [
    { href: '/settings/integrations', label: 'Git providers', exact: true },
    { href: '/settings/integrations/notifications', label: 'Notifications' },
    { href: '/settings/integrations/chatops', label: 'ChatOps' },
    { href: '/settings/integrations/webhooks', label: 'Webhooks' },
    { href: '/settings/integrations/deliveries', label: 'Delivery log' },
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
                            { label: 'Settings', href: '/settings' },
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
