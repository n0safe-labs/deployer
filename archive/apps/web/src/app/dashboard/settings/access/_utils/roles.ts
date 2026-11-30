import type { ManagedRole } from '@/domains/roles/hooks'

/** The catalogue row a stored `user.role` slug names, when the catalogue is readable. */
export function roleBySlug(
    roles: readonly ManagedRole[] | undefined,
    slug: string | null | undefined
): ManagedRole | undefined {
    if (roles === undefined || slug === undefined || slug === null || slug === '') {
        return undefined
    }
    return roles.find((role) => role.name === slug)
}

/** Label when the catalogue knows the slug, the slug itself otherwise, `—` when absent. */
export function roleLabel(
    roles: readonly ManagedRole[] | undefined,
    slug: string | null | undefined
): string {
    if (slug === undefined || slug === null || slug === '') return '—'
    return roleBySlug(roles, slug)?.label ?? slug
}

/** Platform roles, strongest first — the columns of the matrix and the editors. */
export function platformRoles(
    roles: readonly ManagedRole[] | undefined
): ManagedRole[] {
    return (roles ?? [])
        .filter((role) => role.scope === 'platform')
        .sort((a, b) => b.rank - a.rank)
}

/**
 * Roles strictly weaker than the viewer's own.
 *
 * Rank is read from the catalogue, not compared by name: the server refuses a
 * grant at or above the actor's rank, and offering it would be a control that
 * cannot work. An unreadable viewer rank yields no options — fail closed.
 */
export function grantableRoles(
    roles: readonly ManagedRole[],
    viewerRank: number | undefined
): ManagedRole[] {
    if (viewerRank === undefined) return []
    return roles.filter((role) => role.rank < viewerRank)
}
