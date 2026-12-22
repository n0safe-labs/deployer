import { SYSTEM_ROLES_TABLE } from '../authz'

import type {
    Actor,
    CapabilitySet,
    Condition,
    MfaPolicy,
    PermissionViolation,
    Scope,
} from '../authz'

/**
 * The authorization snapshot: what every role grants, and the epoch it was read at.
 *
 * Identity owns the tables this comes from (`AUTHZ-019`); every other process holds it behind `PermissionStore`, so a
 * capability check never reaches a database and there is exactly one policy writer.
 */
export interface CatalogueRole {
    readonly name: string
    readonly permissions: readonly string[]
    /** The scope the role was declared for, when the source knows it (`FEAT-112`). */
    readonly scope?:
        'platform' | 'project' | 'group' | 'environment' | 'service' | 'node'
    /** A custom role bound to one resource; null/absent means assignable anywhere at its scope. */
    readonly resourceId?: string | null
}

/**
 * One live custom-role assignment, as the capability snapshot carries it (`FEAT-112`).
 *
 * The assignment is a GRANT: it names the role (expanded through `roles`), the scope it applies
 * at, and whether it allows or denies. A typed condition is carried and evaluated at decision
 * time (missing facts fail closed); a `node_selector` is resolved by the loader into concrete
 * node-scoped assignments against the persisted node inventory.
 */
export interface CatalogueAssignment {
    readonly id: string
    readonly subjectType: 'user' | 'organization'
    readonly subjectId: string
    readonly role: string
    readonly scope: {
        readonly kind:
            | 'platform'
            | 'project'
            | 'group'
            | 'environment'
            | 'service'
            | 'node'
        readonly id?: string
    }
    readonly effect: 'allow' | 'deny'
    /** Typed condition; absent means unconditional. */
    readonly condition?: Condition
    /** Original `scope_selector` match for a node-selector assignment, when known. */
    readonly scopeSelector?: Readonly<Record<string, string>>
}

export interface PermissionCatalogue {
    readonly epoch: number
    readonly roles: readonly CatalogueRole[]
    /** Live custom-role assignments; absent on a process that has not read identity yet. */
    readonly assignments?: readonly CatalogueAssignment[]
    /**
     * Per-area rollout flags read with the snapshot (`AUTHZ-020`). Optional: a remote snapshot endpoint may send only
     * the policy, in which case the process keeps its current flags.
     */
    readonly modes?: Readonly<Record<string, 'shadow' | 'enforce'>>
    /** `shadow` when the operator pulled the kill switch. */
    readonly killSwitch?: 'shadow' | null
    /**
     * The organisation MFA requirement, read with the same snapshot (`AUTH-064`).
     *
     * Optional so a remote snapshot that predates the policy does not clear an installed one: the refresher installs it
     * only when present.
     */
    readonly mfaPolicy?: MfaPolicy | null
    /**
     * Organisation MFA overrides keyed by organisation id (`AUTH-064`). Optional so a snapshot from a process that
     * predates them keeps the previously installed map instead of clearing it.
     */
    readonly mfaOrganizationPolicies?: Readonly<Record<string, MfaPolicy>>
    /** Fail-closed refusals seen while reading the snapshot (e.g. unresolved node selectors). */
    readonly violations?: readonly PermissionViolation[]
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
            scope: role.scope,
            resourceId: null,
        })),
        assignments: [],
    }
}
