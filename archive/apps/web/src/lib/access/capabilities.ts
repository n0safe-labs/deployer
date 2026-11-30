import {
    capabilitiesOfRole,
    isPermission,
    type Permission,
} from '@deployer/auth/authz'

/**
 * Session → capability set — pure, no React and no auth client.
 *
 * Split from `permissions.ts` for the same reason `platform-role.rules.ts` is split from `platform-role.ts`: importing
 * the hook file builds a Better Auth client at module load, which a unit test cannot do.
 *
 * The old resolver expanded the session's ROLE NAME through the static built-in map, so a custom role — real grants at
 * the API — resolved to `[]` and the browser greyed out everything the server would have allowed (`P1-21`). The order
 * below is what replaces it, and it never treats a name as a grant:
 *
 *   1. the session's own `permissions`, when the server sends them (authoritative, no request);
 *   2. the `GET /roles` row the session role names — `permissions` on that row IS the grant set, so a custom role
 *      resolves with no new endpoint;
 *   3. `capabilitiesOfRole` — the built-in declaration, for the first paint and for a built-in account whose role is not
 *      readable (`user` holds no `role:read`). A custom role answers `[]` here, which is the fail-closed direction.
 */

/** The capabilities a role catalogue row grants, ignoring strings the catalog does not define. */
export interface RoleGrants {
    readonly name: string
    readonly permissions: readonly string[]
}

function asRecord(value: unknown): Record<string, unknown> | null {
    return typeof value === 'object' && value !== null
        ? (value as Record<string, unknown>)
        : null
}

function toCapabilities(value: unknown): readonly Permission[] | null {
    if (!Array.isArray(value)) return null
    return (value as readonly unknown[])
        .filter((entry): entry is string => typeof entry === 'string')
        .filter(isPermission)
}

/** The role name the API stored for this session, or `null` when there is none. */
export function sessionRoleName(session: unknown): string | null {
    const role = asRecord(asRecord(session)?.user)?.role
    return typeof role === 'string' && role.length > 0 ? role : null
}

/**
 * The capability set carried by the session itself.
 *
 * `null` means "the server did not send one" — an empty array is a real answer and is returned as such.
 */
export function sessionCapabilities(
    session: unknown
): readonly Permission[] | null {
    const root = asRecord(session)
    const grant =
        asRecord(root?.session)?.permissions ??
        asRecord(root?.user)?.permissions
    return toCapabilities(grant)
}

/** The grants of the catalogue row named `roleName`, or `null` when the catalogue has no such row. */
export function catalogueCapabilities(
    roles: readonly RoleGrants[],
    roleName: string
): readonly Permission[] | null {
    const row = roles.find((role) => role.name === roleName)
    return row === undefined ? null : toCapabilities(row.permissions)
}

/**
 * The capabilities the UI may render for this session.
 *
 * `roles` is `undefined` until the catalogue loads (or when it cannot be read at all).
 */
export function resolveCapabilities(input: {
    session: unknown
    roles: readonly RoleGrants[] | undefined
}): readonly Permission[] {
    const fromSession = sessionCapabilities(input.session)
    if (fromSession !== null) return fromSession

    const role = sessionRoleName(input.session)
    if (role === null) return []

    const fromCatalogue =
        input.roles === undefined
            ? null
            : catalogueCapabilities(input.roles, role)

    return fromCatalogue ?? capabilitiesOfRole(role)
}
