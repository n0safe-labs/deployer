'use client'

import { usePathname } from 'next/navigation'

import { AppLink } from '@/lib/app-link'

import { SectionTabs } from '@deployer/ui/dashboard'

import type { ReactNode } from 'react'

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
                    { href: '/network', label: 'Overview', exact: true },
                    { href: '/network/providers', label: 'Providers' },
                    { href: '/network/routes', label: 'Routes' },
                    { href: '/network/middlewares', label: 'Middleware' },
                    { href: '/network/certificates', label: 'Certificates' },
                ]}
            />
            {children}
        </div>
    )
}
