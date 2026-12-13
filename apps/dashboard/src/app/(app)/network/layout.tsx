'use client'

import { usePathname } from 'next/navigation'

import { SectionTabs } from '@deployer/ui/dashboard'

import { AppLink } from '@/lib/nav/app-link'

import type { ReactNode } from 'react'
import {
    Network,
    NetworkCertificates,
    NetworkMiddlewares,
    NetworkProviders,
    NetworkRoutes,
} from '@/routes'

/** The Network section: how clients reach the stack, the provider accounts it runs on, and its certificates. */
export default function NetworkLayout({ children }: { children: ReactNode }) {
    const pathname = usePathname()
    return (
        <div className="space-y-6">
            <SectionTabs
                label="Network"
                current={pathname}
                link={AppLink}
                items={[
                    { href: Network(), label: 'Overview', exact: true },
                    { href: NetworkProviders(), label: 'Providers' },
                    { href: NetworkRoutes(), label: 'Routes' },
                    { href: NetworkMiddlewares(), label: 'Middleware' },
                    { href: NetworkCertificates(), label: 'Certificates' },
                ]}
            />
            {children}
        </div>
    )
}
