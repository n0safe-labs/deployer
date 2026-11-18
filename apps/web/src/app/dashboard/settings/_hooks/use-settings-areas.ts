'use client'

import { KeyRound, Server, User } from 'lucide-react'

import { can, type Permission } from '@deployer/auth/authz'

import { useCapabilities } from '@/lib/access/permissions'
import {
    AuthDashboardSettingsAccount,
    AuthDashboardSettingsNode,
    AuthDashboardSettingsSecrets,
} from '@/routes'

import type { SettingsRoute } from '../_components/settings-card'
import type { ComponentType } from 'react'

/**
 * The settings areas that actually have a route. Nothing is listed here without a
 * page: Access (`/settings/access`) and Integrations
 * (`/settings/integrations`) are wave-2 routes, and the pages they replace
 * (`/settings/users`, `/settings/roles`, `/admin/providers`) are deleted.
 */
export type SettingsAreaKey = 'account' | 'secrets' | 'node'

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
