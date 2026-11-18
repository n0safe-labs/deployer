'use client'

import { LayoutGrid } from 'lucide-react'

import { SectionNav, type SectionNavItem } from '@/components/dashboard'
import { AuthDashboardSettings } from '@/routes'

import { useSettingsAreas } from '../_hooks/use-settings-areas'

/**
 * Personal settings first, then the platform-wide ones. The list and its gate come
 * from `useSettingsAreas`, the same source the hub uses, so the strip cannot offer
 * an area the hub omits (or vice versa).
 *
 * `Account` is matched exactly: it is a prefix of its two children (Security,
 * Sessions), and a strip that lights Account on every child says nothing.
 */
export function SettingsNav() {
    const areas = useSettingsAreas()
    const items: readonly SectionNavItem[] = [
        {
            title: 'Overview',
            route: AuthDashboardSettings,
            icon: LayoutGrid,
            exact: true,
        },
        ...areas.map((area) => ({
            title: area.title,
            route: area.route,
            icon: area.icon,
            visible: area.visible,
            exact: area.key === 'account',
        })),
    ]
    return <SectionNav label="Settings sections" items={items} />
}
