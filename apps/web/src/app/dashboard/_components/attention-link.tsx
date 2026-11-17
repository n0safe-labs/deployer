'use client'

import {
    AuthDashboardDeployments,
    AuthDashboardNetwork,
    AuthDashboardNodes,
    DashboardAnalytics,
} from '@/routes'

import type { AttentionItem } from '../_utils/platform-verdict'
import type { ReactNode } from 'react'

const cls =
    'text-xs font-medium text-primary underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-ring'

/** Renders the typed link an attention item points at, in the wave-2 tree. */
export function AttentionLink({
    item,
    children,
}: {
    item: AttentionItem
    children: ReactNode
}) {
    switch (item.target) {
        case 'cluster':
            return (
                <AuthDashboardNodes.Link
                    search={{ tab: 'membership' }}
                    className={cls}
                >
                    {children}
                </AuthDashboardNodes.Link>
            )
        case 'nodes':
            return (
                <AuthDashboardNodes.Link className={cls}>
                    {children}
                </AuthDashboardNodes.Link>
            )
        case 'nodes-capacity':
            return (
                <AuthDashboardNodes.Link
                    search={{ tab: 'capacity' }}
                    className={cls}
                >
                    {children}
                </AuthDashboardNodes.Link>
            )
        case 'network-mesh':
            return (
                <AuthDashboardNodes.Link
                    search={{ tab: 'membership' }}
                    className={cls}
                >
                    {children}
                </AuthDashboardNodes.Link>
            )
        case 'network-ingress':
            return (
                <AuthDashboardNetwork.Link className={cls}>
                    {children}
                </AuthDashboardNetwork.Link>
            )
        case 'analytics':
            return (
                <DashboardAnalytics.Link className={cls}>
                    {children}
                </DashboardAnalytics.Link>
            )
        case 'deployment':
            return item.projectId !== undefined ? (
                <AuthDashboardDeployments.Link
                    search={{
                        project: item.projectId,
                        service: item.serviceId,
                    }}
                    className={cls}
                >
                    {children}
                </AuthDashboardDeployments.Link>
            ) : (
                <AuthDashboardDeployments.Link className={cls}>
                    {children}
                </AuthDashboardDeployments.Link>
            )
    }
}
