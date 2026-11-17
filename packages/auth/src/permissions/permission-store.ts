import { SYSTEM_ROLES_TABLE } from '../authz'

import type { Actor, CapabilitySet, Scope } from '../authz'

/**
 * The authorization snapshot: what every role grants, and the epoch it was read at.
 *
 * Identity owns the tables this comes from (`AUTHZ-019`); every other process holds it behind `PermissionStore`, so a
 * capability check never reaches a database and there is exactly one policy writer.
 */
export interface CatalogueRole {
    readonly name: string
    readonly permissions: readonly string[]
}

export interface PermissionCatalogue {
    readonly epoch: number
    readonly roles: readonly CatalogueRole[]
    /**
     * Per-area rollout flags read with the snapshot (`AUTHZ-020`). Optional: a remote snapshot endpoint may send only
     * the policy, in which case the process keeps its current flags.
     */
    readonly modes?: Readonly<Record<string, 'shadow' | 'enforce'>>
    /** `shadow` when the operator pulled the kill switch. */
    readonly killSwitch?: 'shadow' | null
}

/**
 * Where capabilities and the snapshot come from (`SEC-055`).
 *
 * `capabilities` answers one decision; `snapshot` is what a process installs and refreshes — the epoch on it is how a
 * reader knows whether the snapshot it holds is still the catalogue's. The database-backed implementation lives in
 * `@deployer/shared/core/authz`; a process that has not reached identity yet uses `declaredCatalogue()`.
 */
export interface PermissionStore {
    readonly capabilities: (
        actor: Actor,
        scope: Scope
    ) => Promise<CapabilitySet>
    /**
     * The policy snapshot and the epoch it was read at.
     *
     * Optional so a test double that only decides (and a process that never refreshes) does not have to invent one; a
     * production store MUST implement it — `RoleCatalogueRefresher` treats its absence as "not ready" and keeps the
     * previous snapshot.
     */
    readonly snapshot?: () => Promise<PermissionCatalogue>
}

/** `service:deploy` -> `service`. A permission's area is its resource prefix; rollout flags are per area. */
export function permissionAreaOf(permission: string): string {
    const colon = permission.indexOf(':')
    return colon === -1 ? permission : permission.slice(0, colon)
}

/**
 * The catalogue the CODE declares, used before the first successful read.
 *
 * The seed is written from the same declaration, so this is the same answer the table will give — not a second policy.
 * An empty cache must never mean "no permissions", or the first request after boot would be denied.
 */
export function declaredCatalogue(epoch = 0): PermissionCatalogue {
    return {
        epoch,
        roles: Object.values(SYSTEM_ROLES_TABLE).map((role) => ({
            name: role.name,
            permissions: [...role.permissions],
        })),
    }
}
