import { flattenGroups } from './builder/builder'
import {
    BUNDLES,
    PERMISSIONS,
    SYSTEM_ROLES,
    capabilitiesOfRole,
    type Permission,
} from './definition'

/**
 * Views over the declared catalog, for the checks and the seed.
 *
 * The catalog itself is the builder chain in `definition.ts`; this module only READS it, so a rule about the shape of the
 * catalog is written once instead of in a spec, a generator and a CI script that disagree.
 */

/** A problem the catalog check reports. `no-bundle` means the role editor cannot reach the permission at all. */
export interface CatalogIssue {
    readonly permission: string
    readonly issue: 'no-bundle'
}

/** A permission string in the catalog without a bundle. Empty in a healthy catalog. */
export function catalogIssues(): readonly CatalogIssue[] {
    const bundled = new Set(
        Object.values(BUNDLES).flatMap((group) => flattenGroups(group))
    )
    return Object.keys(PERMISSIONS)
        .filter((permission) => !bundled.has(permission))
        .map((permission) => ({ permission, issue: 'no-bundle' as const }))
}

/** Whether acting on the permission changes state (the 403 matrix and the agent read-only default read this). */
export const isMutating = (permission: Permission): boolean => {
    const { mutating, risk } = PERMISSIONS[permission]
    return mutating ?? (risk !== 'read' && risk !== 'reveal')
}

/** A permission a custom role may never receive. */
export const isSystemOnly = (permission: Permission): boolean =>
    PERMISSIONS[permission].systemOnly === true

/** A permission a project owner may delegate inside their project. */
export const isDelegable = (permission: Permission): boolean =>
    PERMISSIONS[permission].delegable === true

/** Every permission a custom role may offer at all. */
export const grantablePermissions = (): readonly Permission[] =>
    (Object.keys(PERMISSIONS) as Permission[]).filter(
        (permission) => !isSystemOnly(permission)
    )

/**
 * The generated surface: what the docs page and the seed carry, derived once.
 *
 * Sorted so a snapshot is stable; `roles` is the capability list, not a rank, because the subset rule replaced ranks.
 */
export function catalogSnapshot(): {
    readonly permissions: Readonly<
        Record<string, (typeof PERMISSIONS)[Permission]>
    >
    readonly roles: Readonly<Record<string, readonly Permission[]>>
} {
    const roles: Record<string, readonly Permission[]> = {}
    for (const role of Object.keys(SYSTEM_ROLES).sort())
        roles[role] = [...capabilitiesOfRole(role)].sort()
    return { permissions: PERMISSIONS, roles }
}
