/* eslint-disable @typescript-eslint/no-deprecated -- this file IS the deprecated shim: its own exports are what it re-wires onto ./sections. */
import { LayoutDashboard, type LucideIcon } from 'lucide-react'

import { can, type Permission } from '@deployer/auth/authz'

import {
    HOME_ROWS,
    SECTIONS,
    isDestinationActive,
    sectionHasActiveRoute,
    visibleHomeRows,
    visibleSections,
    type Destination,
    type Section,
    type SectionId,
} from './sections'

/**
 * @deprecated The rail catalogue moved to `./sections` (REWORK §2.1: 4 groups,
 * 2 home rows, 14 destinations). This module is a compatibility shim for the two
 * surfaces wave 2/3 have not migrated yet — `command-palette.tsx` and
 * `keyboard-shortcuts.tsx`. Nothing new may import it; delete it when those two
 * read `./sections` + `useCapabilities()` directly.
 */

/** @deprecated Use `SectionId`. */
export type NavGroupId = SectionId | 'platform'

/** @deprecated Use `Destination`. */
export interface NavSubItem {
    title: string
    url: string
}

/** @deprecated Use `Destination`. */
export interface NavItem {
    title: string
    url: string
    icon: LucideIcon
    exact?: boolean
    adminOnly?: boolean
    items?: NavSubItem[]
    hint?: string
    shortcut?: string
    keywords?: string
}

/** @deprecated Use `Section`. */
export interface NavGroup {
    id: NavGroupId
    label: string
    icon: LucideIcon
    adminOnly?: boolean
    hostsProjectTree?: boolean
    items: NavItem[]
}

/**
 * Capabilities that used to be expressed as `adminOnly` rows. Kept so the shim
 * can still tell the palette which entries a non-admin must not see.
 */
const ADMIN_CAPABILITIES: readonly Permission[] = [
    'settings:manage',
    'platform.secret:read',
]

function toNavItem(
    destination: Destination,
    capabilities: readonly Permission[]
): NavItem {
    const gated =
        destination.capability !== undefined &&
        !can(capabilities, destination.capability)
    return {
        title: destination.label,
        url: destination.href,
        icon: destination.icon,
        exact: destination.exact,
        adminOnly: gated,
        hint: destination.hint,
        shortcut: destination.shortcut,
        keywords: destination.keywords,
    }
}

/**
 * @deprecated Read `SECTIONS` + `visibleSections(capabilities)` from `./sections`.
 *
 * The shape the palette and the shortcut table still expect. It is DERIVED, so
 * it can never list a destination the rail does not.
 */
export const NAV_GROUPS: NavGroup[] = [
    {
        id: 'platform',
        label: 'Home',
        icon: LayoutDashboard,
        items: HOME_ROWS.map((row) => toNavItem(row, [])),
    },
    ...SECTIONS.map((section): NavGroup => ({
        id: section.id,
        label: section.label,
        icon: section.icon,
        hostsProjectTree: section.id === 'workloads',
        items: section.items.map((item) => toNavItem(item, [])),
    })),
]

/** @deprecated Use `visibleSections(capabilities)` from `./sections`. */
export function visibleNavGroups(isAdmin: boolean): NavGroup[] {
    // The shim has no capability set, only the legacy boolean. Admin sessions see
    // every row; everyone else sees the ungated set, exactly as the rail does.
    const capabilities: readonly Permission[] = isAdmin ? ADMIN_CAPABILITIES : []
    const groups: NavGroup[] = [
        {
            id: 'platform',
            label: 'Home',
            icon: LayoutDashboard,
            items: visibleHomeRows(capabilities).map((row) =>
                toNavItem(row, capabilities)
            ),
        },
        ...visibleSections(capabilities).map((section): NavGroup => ({
            id: section.id,
            label: section.label,
            icon: section.icon,
            hostsProjectTree: section.id === 'workloads',
            items: section.items.map((item) => toNavItem(item, capabilities)),
        })),
    ]
    return groups.filter((group) => group.items.length > 0)
}

/** @deprecated Use `isDestinationActive` from `./sections`. */
export function isNavItemActive(
    item: Pick<NavItem, 'url' | 'exact'>,
    pathname: string
): boolean {
    return isDestinationActive(
        { href: item.url, exact: item.exact },
        pathname
    )
}

/** @deprecated Use `sectionHasActiveRoute` from `./sections`. */
export function hasActiveNavChild(item: NavItem, pathname: string): boolean {
    return (
        item.items?.some((subItem) => isNavItemActive(subItem, pathname)) ??
        false
    )
}

export { isDestinationActive, sectionHasActiveRoute }
export type { Destination, Section, SectionId }
