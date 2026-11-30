'use client'

import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'

import { can, type Permission } from '@deployer/auth/authz'

import { roleEndpoints } from '@/domains/role/endpoints'
import { useSession } from '@/lib/auth'

import {
    resolveCapabilities,
    sessionCapabilities,
    sessionRoleName,
} from './capabilities'

/**
 * Capability checks for the UI, from the SAME catalog the API enforces.
 *
 * The web must never restate a permission: `role === 'admin'` in a component is the drift the audit found five times
 * (`useCanManageNetwork` and `useIsPlatformAdmin` were byte-identical), and a capability defined in two places disagrees
 * the moment one changes. `PERMISSIONS`/`SYSTEM_ROLES` live in `@deployer/auth/authz`; this module only turns the session
 * into a capability set and asks `can()`.
 *
 * The set comes from `resolveCapabilities`: the session's own grants when the server sends them, else the `GET /roles`
 * row the session role names (so a custom role resolves), else the built-in declaration for the first paint. Never from
 * the role name alone — that is `P1-21`.
 *
 * It is explicitly NOT the boundary: hiding a control is UX. The API refuses on its own (`authzGate`), and a hidden
 * button is not a security control.
 */
export function useCapabilities(): readonly Permission[] {
    const { data: session } = useSession()
    const role = sessionRoleName(session)
    const roles = useQuery({
        ...roleEndpoints.list.queryOptions({
            input: { query: { scope: 'platform' } },
            staleTime: 5 * 60_000,
        }),
        // Only asked when the session does not carry its own grants: a role without `role:read` gets a 403, and the
        // built-in declaration already answers for it.
        enabled: sessionCapabilities(session) === null && role !== null,
    })

    return useMemo(
        () => resolveCapabilities({ session, roles: roles.data?.data }),
        [session, roles.data]
    )
}

/** Whether the signed-in user holds a permission. Unknown roles hold nothing. */
export function useCan(permission: Permission): boolean {
    return can(useCapabilities(), permission)
}

/** A capability the caller does not hold was required. `capability` is the catalog key, safe to show. */
export class CapabilityDenied extends Error {
    constructor(readonly capability: Permission) {
        super(`requires ${capability}`)
        this.name = 'CapabilityDenied'
    }
}

/**
 * Throws unless `granted` holds `permission`.
 *
 * For the paths that cannot branch on a boolean (an event handler, a mutation guard): a silent `return` there is the
 * fake control the audit counts. Render paths keep using `useCan`.
 */
export function requireCapability(
    granted: readonly Permission[],
    permission: Permission
): void {
    if (!can(granted, permission)) throw new CapabilityDenied(permission)
}
