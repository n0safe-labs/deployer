import { PERMISSIONS, isPermission } from '@deployer/auth/authz'

/**
 * Role-matrix DATA — pure, so the shape is testable without React or the API.
 *
 * The rows come from the server's role catalogue (`GET /roles`), never from a
 * prose list in the browser: a second copy of "what a maintainer can do" drifts
 * the moment the catalogue changes. Capabilities are described by the same
 * `PERMISSIONS` catalog the API enforces, so the UI cannot claim more than the
 * server grants.
 */
export interface RoleLike {
    name: string
    rank: number
    label: string
    description: string | null
    permissions: readonly string[]
}

export interface RoleMatrixRow {
    name: string
    label: string
    description: string
    /** Human descriptions of the catalog permissions this role grants. */
    capabilities: readonly string[]
}

/**
 * Strongest role first. A permission string the catalog does not define is
 * dropped rather than rendered: a stale row in the database must not appear to
 * grant something nothing enforces.
 */
export function roleMatrixRows(roles: readonly RoleLike[]): RoleMatrixRow[] {
    return [...roles]
        .sort((a, b) => b.rank - a.rank)
        .map((role) => ({
            name: role.name,
            label: role.label,
            description: role.description ?? '',
            capabilities: [
                ...new Set(
                    role.permissions
                        .filter(isPermission)
                        .map((p) => PERMISSIONS[p].description)
                ),
            ],
        }))
}

/** The live "this person will be able to …" line for the selected role. */
export function roleSummary(role: RoleLike | undefined): string | null {
    if (!role) return null
    const description = role.description?.trim()
    return description ? `${role.label} — ${description}` : role.label
}
