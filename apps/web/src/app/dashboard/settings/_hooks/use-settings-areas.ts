'use client'

import {
    BellRing,
    CheckCheck,
    KeyRound,
    Plug,
    ScrollText,
    Server,
    ShieldCheck,
    User,
    Users,
    Wrench,
} from 'lucide-react'

import { can, type Permission } from '@deployer/auth/authz'

import { useCapabilities } from '@/lib/access/permissions'
import {
    AuthDashboardAdminProviders,
    AuthDashboardSettingsAccount,
    AuthDashboardSettingsApprovals,
    AuthDashboardSettingsAudit,
    AuthDashboardSettingsMaintenance,
    AuthDashboardSettingsNode,
    AuthDashboardSettingsNotifications,
    AuthDashboardSettingsRoles,
    AuthDashboardSettingsSecrets,
    AuthDashboardSettingsUsers,
} from '@/routes'

import type { SettingsRoute } from '../_components/settings-card'
import type { ComponentType } from 'react'

/** The settings areas that actually have a route. Nothing is listed here without a page. */
export type SettingsAreaKey =
    | 'account'
    | 'users'
    | 'roles'
    | 'approvals'
    | 'audit'
    | 'notifications'
    | 'secrets'
    | 'node'
    | 'integrations'
    | 'maintenance'

/** Who the area belongs to: the signed-in account, or this platform. */
export type SettingsAudience = 'account' | 'platform'

export interface SettingsArea {
    key: SettingsAreaKey
    title: string
    description: string
    href: string
    visible: boolean
    /** Why the area is not visible. Null when visible. */
    reason: string | null
    audience: SettingsAudience
    route: SettingsRoute
    icon: ComponentType<{ className?: string }>
}

interface SettingsAreaDefinition {
    key: SettingsAreaKey
    title: string
    description: string
    audience: SettingsAudience
    route: SettingsRoute
    icon: ComponentType<{ className?: string }>
    /** The capability the area's API needs. Null means every signed-in account. */
    permission: Permission | null
}

const AREAS: readonly SettingsAreaDefinition[] = [
    {
        key: 'account',
        title: 'Account',
        description:
            'Your name, email, security, sessions and personal preferences.',
        audience: 'account',
        route: AuthDashboardSettingsAccount,
        icon: User,
        permission: null,
    },
    {
        key: 'users',
        title: 'Users & access',
        description:
            'Who can sign in, which role each person has, and pending invitations.',
        audience: 'platform',
        route: AuthDashboardSettingsUsers,
        icon: Users,
        permission: 'user:list',
    },
    {
        key: 'roles',
        title: 'Roles',
        description:
            'What each platform role can do, and the custom roles you have added.',
        audience: 'platform',
        route: AuthDashboardSettingsRoles,
        icon: ShieldCheck,
        permission: 'role:read',
    },
    {
        key: 'approvals',
        title: 'Approvals',
        description:
            'Actions somebody could not do alone, waiting for a second person to decide.',
        audience: 'platform',
        route: AuthDashboardSettingsApprovals,
        icon: CheckCheck,
        permission: 'approval:read',
    },
    {
        key: 'audit',
        title: 'Audit log',
        description:
            'Every authentication and administration event, with its CSV export.',
        audience: 'platform',
        route: AuthDashboardSettingsAudit,
        icon: ScrollText,
        permission: 'audit:read',
    },
    {
        key: 'notifications',
        title: 'Notifications',
        description:
            'Where alerts are delivered and which events each channel receives.',
        audience: 'platform',
        route: AuthDashboardSettingsNotifications,
        icon: BellRing,
        permission: 'push:stats',
    },
    {
        key: 'secrets',
        title: 'Secrets',
        description:
            'Which node holds each platform secret, by fingerprint, and which nodes are behind.',
        audience: 'platform',
        route: AuthDashboardSettingsSecrets,
        icon: KeyRound,
        permission: 'platform.secret:read',
    },
    {
        key: 'node',
        title: 'This node',
        description:
            "This server's identity, address, region, database and persisted configuration. Most changes apply after a restart.",
        audience: 'platform',
        route: AuthDashboardSettingsNode,
        icon: Server,
        permission: 'settings:manage',
    },
    {
        key: 'integrations',
        title: 'Integrations',
        description:
            'Connect GitHub or GitLab to deploy from, and Cloudflare for DNS records and the public edge tunnel.',
        audience: 'platform',
        route: AuthDashboardAdminProviders,
        icon: Plug,
        permission: 'settings:manage',
    },
    {
        key: 'maintenance',
        title: 'Maintenance',
        description:
            'Docker disk usage on this node, and the deployment retention that is stored but not enforced yet.',
        audience: 'platform',
        route: AuthDashboardSettingsMaintenance,
        icon: Wrench,
        permission: 'settings:manage',
    },
]

/**
 * The one list of settings areas. The hub, the section nav and anything else that
 * indexes settings read it, so those surfaces cannot disagree about membership or
 * about the gate.
 */
export function useSettingsAreas(): readonly SettingsArea[] {
    const capabilities = useCapabilities()
    return AREAS.map(({ permission, ...area }) => {
        const visible =
            permission === null || can(capabilities, permission)
        return {
            ...area,
            href: area.route(),
            visible,
            reason: visible
                ? null
                : `Needs the ${permission} capability.`,
        }
    })
}
