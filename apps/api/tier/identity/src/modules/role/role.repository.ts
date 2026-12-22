import {
    and,
    count,
    desc,
    eq,
    gt,
    inArray,
    isNull,
    lte,
    max,
    ne,
    notExists,
    or,
    sql,
} from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    SYSTEM_ROLES_TABLE,
    parseStoredGrantCondition,
    roleContentHash,
    type PermissionViolation,
    type ScopeKind,
    type StoredGrantCondition,
} from '@deployer/auth/authz'
import {
    catalogueAssignments,
    type CatalogueAssignment,
    type CatalogueRole,
    type NodeInventoryEntry,
} from '@deployer/auth/permissions'
import { clusterNodes } from '@deployer/schema/global/fleet/cluster'
import {
    authzDecisions,
    authzEpoch,
    authzGrantConditions,
    authzGrants,
    authzRoleTemplates,
    authzRoles,
    roles,
    user,
} from '@deployer/schema/global/identity/index'
import {
    projectCollaborators,
    projects,
    services,
} from '@deployer/schema/global/project/deployment'
import { groupGrants, groups } from '@deployer/schema/global/project/group'
import {
    DatabasePort,
    type DatabaseShape,
} from '@deployer/shared/core/modules/database/storage'

import {
    conditionSummary,
    type GroupGrantRecord,
    type TypedGrantConditionKind,
} from './effective-access'

export type { GroupGrantRecord }

/** One role, as the tables store it. `source` says which table answered. */
export type RoleRow = {
    readonly id: string
    readonly name: string
    /** The stored scope kind. `platform` is the product's `global`. */
    readonly scope: ScopeKind
    /** The one resource a custom role is bound to; null means assignable anywhere at its scope. */
    readonly resourceId: string | null
    readonly rank: number
    readonly label: string
    readonly description: string | null
    readonly color: string | null
    readonly isSystem: boolean
    /**
     * Provenance: the slug of the template this role was cloned from at create
     * time, or null when built by hand (always null for a built-in row).
     * `permissions` remains the resolved set; the slug is never re-expanded.
     */
    readonly template: string | null
    readonly permissions: string[]
    /** Live custom assignments, plus the accounts holding a built-in role. */
    readonly assignedCount: number
    /** `legacy` is a custom row in the old `roles` table: editable, but not scope-aware. */
    readonly source: 'builtin' | 'legacy' | 'custom'
}

/**
 * A role without its generated id: what the seed and a custom-role editor write.
 * `template` is optional here so the boot seed (which clones nothing) needs neither
 * field; only the editor's create path stamps it.
 */
export type RoleSeedRow = Omit<
    RoleRow,
    'id' | 'resourceId' | 'assignedCount' | 'source' | 'template'
> & {
    readonly resourceId?: string | null
    readonly template?: string | null
}

/** Fields an update may change. The name is the stable key and never changes. */
export type RolePatch = {
    readonly rank?: number
    readonly label?: string
    readonly description?: string | null
    readonly color?: string | null
    readonly permissions?: readonly string[]
    readonly scope?: ScopeKind
    readonly resourceId?: string | null
}

/** A typed condition as the repository read it back. `summary` is the display sentence. */
export type RoleAssignmentCondition = {
    readonly kind: TypedGrantConditionKind
    readonly params: Readonly<Record<string, unknown>>
    readonly summary: string
}

/** A condition as stored on a grant row; `unknown` preserves raw jsonb the writer did not type. */
export type { StoredGrantCondition }

/** A live custom-role assignment. */
export type RoleAssignmentRow = {
    readonly id: string
    readonly subjectType: 'user' | 'organization'
    readonly subjectId: string
    readonly roleId: string
    readonly roleName: string
    readonly roleLabel: string
    readonly roleRank: number
    readonly roleScope: ScopeKind
    readonly resourceId: string | null
    readonly rolePermissions: string[]
    readonly scope: ScopeKind
    readonly scopeId: string | null
    readonly effect: 'allow' | 'deny'
    readonly expiresAt: Date | null
    readonly notBefore: Date | null
    readonly condition: RoleAssignmentCondition | null
    readonly reason: string | null
    readonly createdAt: Date
}

/** One live grant of a subject, role-backed or direct, with its condition and expiry. */
export type SubjectGrantRow = {
    readonly id: string
    readonly roleId: string | null
    readonly roleName: string | null
    readonly roleScope: ScopeKind | null
    readonly permissions: string[]
    readonly scope: ScopeKind | 'node_selector'
    readonly scopeId: string | null
    readonly effect: 'allow' | 'deny'
    readonly expiresAt: Date | null
    readonly notBefore: Date | null
    readonly condition: StoredGrantCondition | null
    readonly scopeSelector?: Readonly<Record<string, unknown>> | null
    readonly createdAt: Date
}

/** One active node labels row from the persisted node inventory (`cluster_nodes`). */
export type NodeInventoryResult =
    | {
          readonly ok: true
          readonly nodes: readonly NodeInventoryEntry[]
      }
    | { readonly ok: false; readonly reason: string }

/** A role template row, as the editor reads it. */
export type RoleTemplateRow = {
    readonly id: string
    readonly slug: string
    readonly name: string
    readonly label: string
    readonly description: string | null
    readonly scope: ScopeKind
    readonly baseRoleSlug: string | null
    readonly rank: number
    readonly permissions: string[]
    readonly kind: 'system' | 'custom'
    readonly version: number
    readonly createdAt: Date
    readonly updatedAt: Date
}

/** A template row the boot seed writes; `slug` is the upsert key. */
export type RoleTemplateSeedRow = Omit<
    RoleTemplateRow,
    'id' | 'createdAt' | 'updatedAt' | 'version'
>

/** The persisted decision log row, as the admin read returns it. */
export type RoleDecisionRow = {
    readonly id: number
    readonly at: Date
    readonly actorKind: string
    readonly actorId: string
    readonly actorRole: string | null
    readonly permission: string
    readonly resource: string
    readonly action: string
    readonly scopeKind: string
    readonly scopeId: string | null
    readonly decision: 'allow' | 'deny'
    readonly mode: 'shadow' | 'enforce'
    readonly enforced: boolean
    readonly wouldStatus: number
    readonly reason: string
    readonly undeclared: boolean
    readonly correlationId: string | null
}

/** What the writer appends; `id`/`at` are the database's. */
export type NewDecisionRow = Omit<RoleDecisionRow, 'id' | 'at'>

export type AssignmentFilter = {
    readonly subjectId?: string
    readonly roleId?: string
    /** `global` is the product name for the stored `platform` scope. */
    readonly scope?: ScopeKind | 'global'
    readonly scopeId?: string
}

export type AssignmentInput = {
    readonly subjectType: 'user' | 'organization'
    readonly subjectId: string
    readonly roleId: string
    readonly scope: ScopeKind
    readonly scopeId: string | null
    readonly grantedBy: string
    /** Defaults to `allow`; a deny writes an explicit refusal with a reason. */
    readonly effect?: 'allow' | 'deny'
    readonly expiresAt?: Date | null
    readonly notBefore?: Date | null
    readonly condition?: {
        readonly kind: TypedGrantConditionKind
        readonly params: Readonly<Record<string, unknown>>
    } | null
    readonly reason?: string | null
}

/**
 * The next group id in a chain walk: a project root (`projectId !== null`)
 * terminates the chain after being included, so a grant above the project
 * boundary can never be folded into project-scope permissions.
 */
export function groupChainNextId(
    row:
        | {
              readonly parentId: string | null
              readonly projectId: string | null
          }
        | undefined
): string | null {
    if (row?.projectId !== null) return null
    return row.parentId
}

/** Metadata of an external project/group grant revoked through `role.unassign`. */
export type RevokedExternalGrant = {
    readonly grantKind: 'project_collaborator' | 'group_grant'
    readonly subjectId: string
    readonly role: string
    readonly projectId: string | null
    readonly scopeId: string | null
}

/** Project membership facts for a revoke rank check. */
export type ProjectRankContext = {
    readonly ownerId: string
    readonly actorRole: string | null
}

/** One node of a full group chain, leaf first up to and including the project root. */
export type GroupRankNode = {
    readonly id: string
    readonly parentId: string | null
    readonly ownerId: string
    readonly projectId: string | null
}

export type GroupRankChainResult =
    | { readonly ok: true; readonly nodes: readonly GroupRankNode[] }
    | {
          readonly ok: false
          readonly reason: 'missing' | 'cycle' | 'depth-exceeded'
      }

/** A group grant row that may count for one actor on a chain. */
export type ActorGroupGrant = {
    readonly id: string
    readonly groupId: string
    readonly subjectType: 'user' | 'role'
    readonly subjectId: string
    readonly role: string
}

/** External (non-authz) grant metadata resolved before a rank-checked revoke. */
export type ExternalGrantInfo =
    | {
          readonly grantKind: 'project_collaborator'
          readonly id: string
          readonly projectId: string
          readonly userId: string
          readonly role: string
      }
    | {
          readonly grantKind: 'group_grant'
          readonly id: string
          readonly groupId: string
          readonly projectId: string | null
          readonly subjectType: 'user' | 'role'
          readonly subjectId: string
          readonly role: string
      }

export type RoleRepositoryShape = {
    readonly list: (
        scope?: ScopeKind
    ) => Effect.Effect<RoleRow[], never, DatabasePort>
    /** Whether `name` is a platform role this deployment knows (built-in or custom). */
    readonly isKnownPlatformRole: (
        name: string
    ) => Effect.Effect<boolean, never, DatabasePort>
    /** Upsert on `(scope, name)`: re-seeding refreshes the built-in roles and never duplicates one. */
    readonly seed: (
        rows: readonly RoleSeedRow[]
    ) => Effect.Effect<void, never, DatabasePort>
    readonly findById: (
        id: string
    ) => Effect.Effect<RoleRow | null, never, DatabasePort>
    /** The platform role a `user.role` string names, built-in or custom, with its permissions. */
    readonly findPlatformByName: (
        name: string
    ) => Effect.Effect<RoleRow | null, never, DatabasePort>
    readonly findByName: (
        name: string
    ) => Effect.Effect<RoleRow | null, never, DatabasePort>
    readonly create: (
        row: RoleSeedRow
    ) => Effect.Effect<RoleRow, never, DatabasePort>
    readonly update: (
        id: string,
        patch: RolePatch
    ) => Effect.Effect<RoleRow | null, never, DatabasePort>
    /**
     * `deleted` when the row went, `held` when an account or a live assignment still uses it,
     * `missing` when there was no such role.
     */
    readonly delete: (
        id: string
    ) => Effect.Effect<'deleted' | 'held' | 'missing', never, DatabasePort>
    readonly countLiveAssignments: (
        roleId: string
    ) => Effect.Effect<number, never, DatabasePort>
    readonly countUsersWithRole: (
        name: string
    ) => Effect.Effect<number, never, DatabasePort>
    /** Every live assignment, optionally narrowed. */
    readonly listAssignments: (
        filter?: AssignmentFilter
    ) => Effect.Effect<RoleAssignmentRow[], never, DatabasePort>
    readonly findAssignmentById: (
        id: string
    ) => Effect.Effect<RoleAssignmentRow | null, never, DatabasePort>
    /** Idempotent replace: the subject's existing live grant of the same role is revoked. */
    readonly assign: (
        input: AssignmentInput
    ) => Effect.Effect<RoleAssignmentRow | null, never, DatabasePort>
    readonly unassign: (
        id: string
    ) => Effect.Effect<'revoked' | 'missing', never, DatabasePort>
    /**
     * Revoke a non-authz project grant by id: a `project_collaborators` row (the DB
     * trigger removes its mirrored root group grant) or a `group_grants` row (a user
     * grant on the project root also removes its mirrored collaborator row). Returns
     * the metadata for the audit event, or null when neither table has the id.
     */
    readonly revokeExternalGrant: (
        id: string
    ) => Effect.Effect<RevokedExternalGrant | null, never, DatabasePort>
    /** Resolve one project membership row for a revoke rank check; null when the project does not exist. */
    readonly projectRankContext: (
        projectId: string,
        actorId: string
    ) => Effect.Effect<ProjectRankContext | null, never, DatabasePort>
    /** The project a service belongs to, or null when the service does not exist. */
    readonly serviceProjectId: (
        serviceId: string
    ) => Effect.Effect<string | null, never, DatabasePort>
    /**
     * The full group chain leaf-to-root for a revoke rank check. Unlike `groupChain`, a
     * cycle or a chain deeper than 64 nodes fails closed instead of being silently truncated.
     */
    readonly groupRankChain: (
        groupId: string
    ) => Effect.Effect<GroupRankChainResult, never, DatabasePort>
    /** Group grants on `groupIds` that match the actor as a user or via `roleNames`. */
    readonly actorGroupGrants: (
        groupIds: readonly string[],
        actorId: string,
        roleNames: readonly string[]
    ) => Effect.Effect<ActorGroupGrant[], never, DatabasePort>
    /** Read an external grant without deleting it, so the service can rank-check first. */
    readonly findExternalGrant: (
        id: string
    ) => Effect.Effect<ExternalGrantInfo | null, never, DatabasePort>
    /** The group id chain from the group itself up to its root (capped at 8 nodes). */
    readonly groupChain: (
        groupId: string,
        maxDepth?: number
    ) => Effect.Effect<readonly string[], never, DatabasePort>
    /** The root group row whose `projectId` is this project, or null. */
    readonly projectRootGroupId: (
        projectId: string
    ) => Effect.Effect<string | null, never, DatabasePort>
    /** Role templates, optionally narrowed to one stored scope. */
    readonly listTemplates: (
        scope?: ScopeKind
    ) => Effect.Effect<RoleTemplateRow[], never, DatabasePort>
    readonly findTemplateBySlug: (
        slug: string
    ) => Effect.Effect<RoleTemplateRow | null, never, DatabasePort>
    /** Upsert on `slug`; a template edit does not change a decision, so no epoch bump. */
    readonly seedTemplates: (
        rows: readonly RoleTemplateSeedRow[]
    ) => Effect.Effect<void, never, DatabasePort>
    /** Every live grant of a subject, role-backed or direct, with condition and expiry. */
    readonly listSubjectGrants: (
        subjectId: string
    ) => Effect.Effect<SubjectGrantRow[], never, DatabasePort>
    /**
     * The subject's group grants: direct (`subjectType = 'user'`) plus every grant
     * held by one of `roleNames` (`subjectType = 'role'`). Read-only — identity is a
     * registered reader of `group_grants`/`groups`; the project service stays the
     * only writer and the only resolver of the group ladder.
     */
    readonly listSubjectGroupGrants: (
        subjectId: string,
        roleNames: readonly string[]
    ) => Effect.Effect<GroupGrantRecord[], never, DatabasePort>
    /** Active node labels from `cluster_nodes`, or a typed failure when the inventory cannot be read. */
    readonly listNodeInventory: () => Effect.Effect<
        NodeInventoryResult,
        never,
        DatabasePort
    >
    /** Append decisions and prune the oldest beyond `DECISION_LOG_LIMIT`, in one transaction. */
    readonly appendDecisions: (
        entries: readonly NewDecisionRow[]
    ) => Effect.Effect<void, never, DatabasePort>
    /** Newest decisions first, bounded by `limit`. */
    readonly recentDecisions: (
        limit: number
    ) => Effect.Effect<RoleDecisionRow[], never, DatabasePort>
    /** The account's stored platform role, or null when it does not exist. */
    readonly userRole: (
        userId: string
    ) => Effect.Effect<string | null, never, DatabasePort>
    /** Every platform role with its permissions, for the authorization snapshot (`SEC-055`). */
    readonly loadCatalogue: () => Effect.Effect<
        {
            epoch: number
            roles: CatalogueRole[]
            assignments: CatalogueAssignment[]
            violations?: readonly PermissionViolation[]
        },
        never,
        DatabasePort
    >
}

/**
 * The upsert itself, over a database handle: the seeder and the repository share it, so there is one statement.
 *
 * A re-seed changes what built-in roles GRANT, so the epoch moves in the same transaction: otherwise every
 * running process keeps the permissions it loaded at boot and a deployment that adds a permission to a role
 * takes effect only after a restart (the cache would outlive the edit that invalidated it).
 */
export async function upsertRoles(
    db: DatabaseShape['db'],
    rows: readonly RoleSeedRow[]
): Promise<void> {
    if (rows.length === 0) return
    await db.transaction(async (tx) => {
        await tx
            .insert(roles)
            .values(
                // `template` is provenance on `authz_roles` only; the legacy `roles`
                // table has no such column, so it is stripped here with `resourceId`.
                rows.map(
                    ({
                        resourceId: _resourceId,
                        template: _template,
                        ...row
                    }) => ({
                        ...row,
                        permissions: [...row.permissions],
                    })
                )
            )
            .onConflictDoUpdate({
                target: [roles.scope, roles.name],
                // `excluded` is the row that WOULD have been inserted. Referencing `roles.rank` here would set the column to
                // itself and silently freeze every built-in role at its first-seeded permissions.
                set: {
                    rank: sql`excluded.rank`,
                    label: sql`excluded.label`,
                    description: sql`excluded.description`,
                    color: sql`excluded.color`,
                    isSystem: sql`excluded.is_system`,
                    permissions: sql`excluded.permissions`,
                    updatedAt: new Date(),
                },
            })
        await bumpAuthzEpoch(tx)
    })
}

/**
 * Bump the authorization epoch, in whatever transaction the caller is in.
 *
 * A role write and the epoch bump must COMMIT TOGETHER. Written separately, an update that
 * commits and a bump that does not leaves every process's permission snapshot pinned at the old
 * epoch: the change is stored but no reader ever reloads, and the cache outlives the edit it was
 * built for. The bump is monotonic in SQL (`value + 1`), so two concurrent bumps both land.
 */
export async function bumpAuthzEpoch(
    db: Pick<DatabaseShape['db'], 'insert'>
): Promise<void> {
    await db
        .insert(authzEpoch)
        .values({ id: 'global', value: 1 })
        .onConflictDoUpdate({
            target: authzEpoch.id,
            set: { value: sql`${authzEpoch.value} + 1`, updatedAt: new Date() },
        })
}

/**
 * The decision log's fixed window (`AUTHZ-030`).
 *
 * `appendDecisions` keeps the newest 5000 rows and deletes the rest inside the same
 * transaction, so a busy explain loop cannot turn the table into an unbounded PII
 * archive. It is exported so the contract's `bounded` answer and the retention spec
 * read the same number.
 */
export const DECISION_LOG_LIMIT = 5000

/** The newest id to DELETE, or null while the table is still inside its window. */
export function retentionCutoff(
    maxId: number,
    keep: number = DECISION_LOG_LIMIT
): number | null {
    const cutoff = maxId - keep
    return cutoff > 0 ? cutoff : null
}

/**
 * The JSONB condition a grant carries.
 *
 * `authz_grants` requires a non-null condition for a deny, so a deny ALWAYS gets one
 * (its reason when no typed predicate was supplied). An unconditional allow keeps the
 * column null, as it always has.
 */
export function grantConditionJson(
    effect: 'allow' | 'deny',
    condition: {
        readonly kind: TypedGrantConditionKind
        readonly params: Readonly<Record<string, unknown>>
    } | null,
    reason: string | null
): Readonly<Record<string, unknown>> | null {
    if (condition === null) {
        if (effect === 'deny') return { reason: reason ?? 'denied' }
        return null
    }
    return {
        ...condition.params,
        kind: condition.kind,
        ...(reason === null ? {} : { reason }),
    }
}

export type ConditionColumns = {
    readonly conditionJson: unknown
    readonly conditionKind: string | null
    readonly conditionParams: unknown
    readonly conditionReason: string | null
}

/**
 * The typed condition of a joined grant row, from the sibling row or the JSONB fallback.
 *
 * Delegates to the shared parser so the live path, shared catalogue loader and explain
 * read the same stored shape; malformed/unknown conditions stay fail-closed.
 */
export function parseGrantCondition(
    row: ConditionColumns,
    effect?: 'allow' | 'deny'
): StoredGrantCondition | null {
    return parseStoredGrantCondition(row, effect)
}

/** The display form of a joined grant row's typed condition. */
function conditionOf(
    row: ConditionColumns,
    effect?: 'allow' | 'deny'
): RoleAssignmentCondition | null {
    const typed = parseGrantCondition(row, effect)
    if (typed === null || typed.kind === 'unknown') return null
    const condition = { kind: typed.kind, params: typed.params }
    return {
        ...condition,
        summary: conditionSummary(condition) ?? 'condition',
    }
}

/** A plain object guard for untyped JSONB columns. */
function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** The reason a deny/condition carries, preferring the typed sibling row. */
function conditionReasonOf(row: {
    readonly conditionJson: unknown
    readonly conditionReason: string | null
}): string | null {
    if (row.conditionReason !== null) return row.conditionReason
    return isRecord(row.conditionJson) &&
        typeof row.conditionJson.reason === 'string'
        ? row.conditionJson.reason
        : null
}

/** The `roles` row as the domain reads it. */
function toBuiltInRow(
    row: typeof roles.$inferSelect,
    assignedCount = 0
): RoleRow {
    return {
        id: row.id,
        name: row.name,
        scope: row.scope as ScopeKind,
        resourceId: null,
        rank: row.rank,
        label: row.label,
        description: row.description,
        color: row.color,
        isSystem: row.isSystem,
        // A built-in row was never cloned from a template in the editor.
        template: null,
        permissions: [...row.permissions],
        assignedCount,
        source: row.isSystem ? 'builtin' : 'legacy',
    }
}

/** The `authz_roles` row as the domain reads it. */
function toCustomRow(
    row: typeof authzRoles.$inferSelect,
    assignedCount = 0
): RoleRow {
    return {
        id: row.id,
        name: row.name,
        scope: row.scopeKind,
        resourceId: row.resourceId,
        rank: row.rank,
        label: row.label ?? row.name,
        description: row.description,
        color: row.color,
        isSystem: row.kind === 'system',
        template: row.sourceTemplateSlug,
        permissions: [...row.permissions],
        assignedCount,
        source: 'custom',
    }
}

type AssignmentJoinRow = {
    readonly id: string
    readonly subjectType: string
    readonly subjectId: string
    readonly roleId: string
    readonly scopeType: string
    readonly scopeId: string | null
    readonly effect: string
    readonly createdAt: Date
    readonly expiresAt: Date | null
    readonly notBefore: Date | null
    readonly conditionJson: unknown
    readonly conditionKind: string | null
    readonly conditionParams: unknown
    readonly conditionReason: string | null
}

function assignmentRow(
    row: AssignmentJoinRow,
    role: {
        name: string
        label: string | null
        rank: number
        scopeKind: string
        resourceId: string | null
        permissions: readonly string[]
    }
): RoleAssignmentRow {
    return {
        id: row.id,
        subjectType:
            row.subjectType === 'organization' ? 'organization' : 'user',
        subjectId: row.subjectId,
        roleId: row.roleId,
        roleName: role.name,
        roleLabel: role.label ?? role.name,
        roleRank: role.rank,
        roleScope: role.scopeKind as ScopeKind,
        resourceId: role.resourceId,
        rolePermissions: [...role.permissions],
        scope: row.scopeType as ScopeKind,
        scopeId: row.scopeId,
        effect: row.effect === 'deny' ? 'deny' : 'allow',
        expiresAt: row.expiresAt,
        notBefore: row.notBefore,
        condition: conditionOf(row, row.effect === 'deny' ? 'deny' : 'allow'),
        reason: conditionReasonOf(row),
        createdAt: row.createdAt,
    }
}

/** The template row as the editor reads it. */
function templateRow(
    row: typeof authzRoleTemplates.$inferSelect
): RoleTemplateRow {
    return {
        id: row.id,
        slug: row.slug,
        name: row.name,
        label: row.label,
        description: row.description,
        scope: row.scopeKind,
        baseRoleSlug: row.baseRoleSlug,
        rank: row.rank,
        permissions: [...row.permissions],
        kind: row.kind,
        version: row.version,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

/**
 * The template upsert, on `slug`.
 *
 * Templates describe a picker; they do not grant anything, so this deliberately does
 * not bump `authz_epoch`. `version` is not touched: a restart is not an edit.
 */
export async function upsertRoleTemplates(
    db: DatabaseShape['db'],
    rows: readonly RoleTemplateSeedRow[]
): Promise<void> {
    if (rows.length === 0) return
    await db
        .insert(authzRoleTemplates)
        .values(
            rows.map((row) => ({
                slug: row.slug,
                name: row.name,
                label: row.label,
                description: row.description,
                scopeKind: row.scope,
                baseRoleSlug: row.baseRoleSlug,
                rank: row.rank,
                permissions: [...row.permissions],
                kind: row.kind,
            }))
        )
        .onConflictDoUpdate({
            target: authzRoleTemplates.slug,
            set: {
                name: sql`excluded.name`,
                label: sql`excluded.label`,
                description: sql`excluded.description`,
                scopeKind: sql`excluded.scope_kind`,
                baseRoleSlug: sql`excluded.base_role_slug`,
                rank: sql`excluded.rank`,
                permissions: sql`excluded.permissions`,
                kind: sql`excluded.kind`,
                updatedAt: new Date(),
            },
        })
}

/**
 * Active (non-banned) humans holding `role`, for the boot invariant (`SEC-081`).
 *
 * `user.role` is the projection the authz snapshot reads; a banned owner does not count because they cannot sign in to
 * recover anything. Kept beside `upsertRoles` so the seed and the check read the same table without a service hop.
 */
export async function countActiveUsersWithRole(
    db: DatabaseShape['db'],
    role: string
): Promise<number> {
    const [row] = await db
        .select({ value: count() })
        .from(user)
        .where(
            and(
                eq(user.role, role),
                or(eq(user.banned, false), isNull(user.banned))
            )
        )
    return row?.value ?? 0
}

/**
 * The role catalogue: reads for the picker, and the idempotent seed that keeps the built-ins in sync.
 *
 * The database is yielded inside the method that queries with it, so this is a class the module provides
 * with `useClass` — no `serviceOver` closure and no factory holding the queries.
 */
export class RoleRepository extends Context.Service<
    RoleRepository,
    RoleRepositoryShape
>()('identity/RoleRepository') {
    static readonly live = class RoleRepositoryImpl implements RoleRepositoryShape {
        isKnownPlatformRole(
            name: string
        ): ReturnType<RoleRepositoryShape['isKnownPlatformRole']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* Effect.promise(async () => {
                    const [builtIn] = await database.db
                        .select({ id: roles.id })
                        .from(roles)
                        .where(
                            and(
                                eq(roles.scope, 'platform'),
                                eq(roles.name, name)
                            )
                        )
                        .limit(1)
                    if (builtIn !== undefined) return true
                    const [custom] = await database.db
                        .select({ id: authzRoles.id })
                        .from(authzRoles)
                        .where(
                            and(
                                eq(authzRoles.scopeKind, 'platform'),
                                eq(authzRoles.name, name)
                            )
                        )
                        .limit(1)
                    return custom !== undefined
                })
            })
        }

        list(scope?: ScopeKind): ReturnType<RoleRepositoryShape['list']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* Effect.promise(async () => {
                    const [
                        builtInRows,
                        customRows,
                        assignmentCounts,
                        userCounts,
                    ] = await Promise.all([
                        database.db.select().from(roles),
                        database.db.select().from(authzRoles),
                        database.db
                            .select({
                                roleId: authzGrants.roleId,
                                value: count(),
                            })
                            .from(authzGrants)
                            .where(isNull(authzGrants.revokedAt))
                            .groupBy(authzGrants.roleId),
                        database.db
                            .select({
                                role: user.role,
                                value: count(),
                            })
                            .from(user)
                            .groupBy(user.role),
                    ])

                    const byAssignment = new Map(
                        assignmentCounts.flatMap((row) =>
                            row.roleId === null
                                ? []
                                : [[row.roleId, row.value] as const]
                        )
                    )
                    const byUser = new Map(
                        userCounts.map((row) => [row.role, row.value] as const)
                    )

                    const builtIn = builtInRows.map((row) =>
                        toBuiltInRow(row, byUser.get(row.name) ?? 0)
                    )
                    const names = new Set(builtIn.map((row) => row.name))
                    const custom = customRows.flatMap((row) => {
                        // A custom row can never shadow a code-owned role.
                        if (
                            row.name in SYSTEM_ROLES_TABLE ||
                            names.has(row.name)
                        )
                            return []
                        return [
                            toCustomRow(
                                row,
                                (byAssignment.get(row.id) ?? 0) +
                                    (byUser.get(row.name) ?? 0)
                            ),
                        ]
                    })

                    return [...builtIn, ...custom]
                        .filter(
                            (row) => scope === undefined || row.scope === scope
                        )
                        .sort(
                            (left, right) =>
                                left.scope.localeCompare(right.scope) ||
                                right.rank - left.rank ||
                                left.name.localeCompare(right.name)
                        )
                })
            })
        }

        seed(
            rows: readonly RoleSeedRow[]
        ): ReturnType<RoleRepositoryShape['seed']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* Effect.promise(() =>
                    upsertRoles(database.db, rows)
                )
            })
        }

        findById(id: string): ReturnType<RoleRepositoryShape['findById']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* Effect.promise(async () => {
                    const [builtIn] = await database.db
                        .select()
                        .from(roles)
                        .where(eq(roles.id, id))
                        .limit(1)
                    if (builtIn !== undefined) return toBuiltInRow(builtIn)
                    const [custom] = await database.db
                        .select()
                        .from(authzRoles)
                        .where(eq(authzRoles.id, id))
                        .limit(1)
                    return custom === undefined ? null : toCustomRow(custom)
                })
            })
        }

        findPlatformByName(
            name: string
        ): ReturnType<RoleRepositoryShape['findPlatformByName']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* Effect.promise(async () => {
                    const [builtIn] = await database.db
                        .select()
                        .from(roles)
                        .where(
                            and(
                                eq(roles.scope, 'platform'),
                                eq(roles.name, name)
                            )
                        )
                        .limit(1)
                    if (builtIn !== undefined) return toBuiltInRow(builtIn)
                    const [custom] = await database.db
                        .select()
                        .from(authzRoles)
                        .where(
                            and(
                                eq(authzRoles.scopeKind, 'platform'),
                                eq(authzRoles.name, name)
                            )
                        )
                        .limit(1)
                    return custom === undefined ? null : toCustomRow(custom)
                })
            })
        }

        findByName(
            name: string
        ): ReturnType<RoleRepositoryShape['findByName']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* Effect.promise(async () => {
                    const [builtIn] = await database.db
                        .select()
                        .from(roles)
                        .where(eq(roles.name, name))
                        .limit(1)
                    if (builtIn !== undefined) return toBuiltInRow(builtIn)
                    const [custom] = await database.db
                        .select()
                        .from(authzRoles)
                        .where(eq(authzRoles.name, name))
                        .limit(1)
                    return custom === undefined ? null : toCustomRow(custom)
                })
            })
        }

        create(row: RoleSeedRow): ReturnType<RoleRepositoryShape['create']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* Effect.promise(() =>
                    database.db.transaction(async (tx) => {
                        const [created] = await tx
                            .insert(authzRoles)
                            .values({
                                name: row.name,
                                kind: 'custom',
                                scopeKind: row.scope,
                                permissions: [...row.permissions],
                                contentHash: roleContentHash({
                                    name: row.name,
                                    scopeKind: row.scope,
                                    permissions: row.permissions,
                                }),
                                resourceId: row.resourceId ?? null,
                                sourceTemplateSlug: row.template ?? null,
                                rank: row.rank,
                                label: row.label,
                                description: row.description,
                                color: row.color,
                            })
                            .returning()
                        if (created === undefined)
                            throw new Error('role insert returned no row')
                        // The row and its epoch bump are one commit (see `bumpAuthzEpoch`).
                        await bumpAuthzEpoch(tx)
                        return toCustomRow(created)
                    })
                )
            })
        }

        update(
            id: string,
            patch: RolePatch
        ): ReturnType<RoleRepositoryShape['update']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* Effect.promise(() =>
                    database.db.transaction(async (tx) => {
                        const [custom] = await tx
                            .select()
                            .from(authzRoles)
                            .where(eq(authzRoles.id, id))
                            .limit(1)
                        if (custom !== undefined) {
                            const next = {
                                name: custom.name,
                                scopeKind: patch.scope ?? custom.scopeKind,
                                permissions:
                                    patch.permissions === undefined
                                        ? [...custom.permissions]
                                        : [...patch.permissions],
                            }
                            const [updated] = await tx
                                .update(authzRoles)
                                .set({
                                    ...(patch.scope === undefined
                                        ? {}
                                        : { scopeKind: patch.scope }),
                                    ...(patch.rank === undefined
                                        ? {}
                                        : { rank: patch.rank }),
                                    ...(patch.resourceId === undefined
                                        ? {}
                                        : { resourceId: patch.resourceId }),
                                    ...(patch.label === undefined
                                        ? {}
                                        : { label: patch.label }),
                                    ...(patch.description === undefined
                                        ? {}
                                        : { description: patch.description }),
                                    ...(patch.color === undefined
                                        ? {}
                                        : { color: patch.color }),
                                    ...(patch.permissions === undefined
                                        ? {}
                                        : {
                                              permissions: [
                                                  ...patch.permissions,
                                              ],
                                          }),
                                    contentHash: roleContentHash(next),
                                    updatedAt: new Date(),
                                })
                                .where(eq(authzRoles.id, id))
                                .returning()
                            if (updated === undefined) return null
                            await bumpAuthzEpoch(tx)
                            return toCustomRow(updated)
                        }

                        const [builtIn] = await tx
                            .select()
                            .from(roles)
                            .where(eq(roles.id, id))
                            .limit(1)
                        if (builtIn === undefined) return null
                        const [updated] = await tx
                            .update(roles)
                            .set({
                                ...(patch.rank === undefined
                                    ? {}
                                    : { rank: patch.rank }),
                                ...(patch.label === undefined
                                    ? {}
                                    : { label: patch.label }),
                                ...(patch.description === undefined
                                    ? {}
                                    : { description: patch.description }),
                                ...(patch.color === undefined
                                    ? {}
                                    : { color: patch.color }),
                                ...(patch.permissions === undefined
                                    ? {}
                                    : {
                                          permissions: [...patch.permissions],
                                      }),
                                updatedAt: new Date(),
                            })
                            .where(eq(roles.id, id))
                            .returning()
                        if (updated === undefined) return null
                        await bumpAuthzEpoch(tx)
                        return toBuiltInRow(updated)
                    })
                )
            })
        }

        /**
         * Delete a custom role, refusing while an account still holds it OR a live assignment
         * names it — as ONE statement.
         *
         * The service's count is a friendly read; this is the guard. `NOT EXISTS (… user.role =
         * roles.name)` and `NOT EXISTS (… authz_grants.role_id = authz_roles.id)` are evaluated
         * inside the DELETE, so a grant committed between a read and the delete cannot leave a
         * role that no longer exists.
         */
        delete(id: string): ReturnType<RoleRepositoryShape['delete']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* Effect.promise(() =>
                    database.db.transaction(async (tx) => {
                        const deletedCustom = await tx
                            .delete(authzRoles)
                            .where(
                                and(
                                    eq(authzRoles.id, id),
                                    notExists(
                                        tx
                                            .select({ held: sql`1` })
                                            .from(authzGrants)
                                            .where(
                                                and(
                                                    eq(
                                                        authzGrants.roleId,
                                                        authzRoles.id
                                                    ),
                                                    isNull(
                                                        authzGrants.revokedAt
                                                    )
                                                )
                                            )
                                    ),
                                    notExists(
                                        tx
                                            .select({ held: sql`1` })
                                            .from(user)
                                            .where(
                                                eq(user.role, authzRoles.name)
                                            )
                                    )
                                )
                            )
                            .returning({ id: authzRoles.id })
                        if (deletedCustom.length > 0) {
                            await bumpAuthzEpoch(tx)
                            return 'deleted' as const
                        }
                        const [custom] = await tx
                            .select({ id: authzRoles.id })
                            .from(authzRoles)
                            .where(eq(authzRoles.id, id))
                            .limit(1)
                        if (custom !== undefined) return 'held' as const

                        const deletedBuiltIn = await tx
                            .delete(roles)
                            .where(
                                and(
                                    eq(roles.id, id),
                                    notExists(
                                        tx
                                            .select({ held: sql`1` })
                                            .from(user)
                                            .where(eq(user.role, roles.name))
                                    )
                                )
                            )
                            .returning({ id: roles.id })
                        if (deletedBuiltIn.length > 0) {
                            await bumpAuthzEpoch(tx)
                            return 'deleted' as const
                        }
                        const [builtIn] = await tx
                            .select({ id: roles.id })
                            .from(roles)
                            .where(eq(roles.id, id))
                            .limit(1)
                        return builtIn === undefined
                            ? ('missing' as const)
                            : ('held' as const)
                    })
                )
            })
        }

        countLiveAssignments(
            roleId: string
        ): ReturnType<RoleRepositoryShape['countLiveAssignments']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* Effect.promise(async () => {
                    const [row] = await database.db
                        .select({ value: count() })
                        .from(authzGrants)
                        .where(
                            and(
                                eq(authzGrants.roleId, roleId),
                                isNull(authzGrants.revokedAt)
                            )
                        )
                    return row?.value ?? 0
                })
            })
        }

        countUsersWithRole(
            name: string
        ): ReturnType<RoleRepositoryShape['countUsersWithRole']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* Effect.promise(async () => {
                    const [row] = await database.db
                        .select({ value: count() })
                        .from(user)
                        .where(eq(user.role, name))
                    return row?.value ?? 0
                })
            })
        }

        listAssignments(
            filter: AssignmentFilter = {}
        ): ReturnType<RoleRepositoryShape['listAssignments']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* Effect.promise(async () => {
                    const conditions = [
                        isNull(authzGrants.revokedAt),
                        ne(authzGrants.scopeType, 'node_selector'),
                        inArray(authzGrants.subjectType, [
                            'user',
                            'organization',
                        ]),
                    ]
                    if (filter.subjectId !== undefined)
                        conditions.push(
                            eq(authzGrants.subjectId, filter.subjectId)
                        )
                    if (filter.roleId !== undefined)
                        conditions.push(eq(authzGrants.roleId, filter.roleId))
                    if (filter.scope !== undefined)
                        conditions.push(
                            eq(
                                authzGrants.scopeType,
                                filter.scope === 'global'
                                    ? 'platform'
                                    : filter.scope
                            )
                        )
                    if (filter.scopeId !== undefined)
                        conditions.push(eq(authzGrants.scopeId, filter.scopeId))

                    const rows = await database.db
                        .select({
                            id: authzGrants.id,
                            subjectType: authzGrants.subjectType,
                            subjectId: authzGrants.subjectId,
                            roleId: authzGrants.roleId,
                            scopeType: authzGrants.scopeType,
                            scopeId: authzGrants.scopeId,
                            effect: authzGrants.effect,
                            expiresAt: authzGrants.expiresAt,
                            notBefore: authzGrants.notBefore,
                            conditionJson: authzGrants.condition,
                            conditionKind: authzGrantConditions.kind,
                            conditionParams: authzGrantConditions.params,
                            conditionReason: authzGrantConditions.reason,
                            createdAt: authzGrants.createdAt,
                            roleName: authzRoles.name,
                            roleLabel: authzRoles.label,
                            roleRank: authzRoles.rank,
                            roleScope: authzRoles.scopeKind,
                            resourceId: authzRoles.resourceId,
                            rolePermissions: authzRoles.permissions,
                        })
                        .from(authzGrants)
                        .innerJoin(
                            authzRoles,
                            eq(authzRoles.id, authzGrants.roleId)
                        )
                        .leftJoin(
                            authzGrantConditions,
                            eq(authzGrantConditions.grantId, authzGrants.id)
                        )
                        .where(and(...conditions))
                        .orderBy(desc(authzGrants.createdAt))

                    return rows.flatMap((row) =>
                        row.roleId === null
                            ? []
                            : [
                                  assignmentRow(
                                      { ...row, roleId: row.roleId },
                                      {
                                          name: row.roleName,
                                          label: row.roleLabel,
                                          rank: row.roleRank,
                                          scopeKind: row.roleScope,
                                          resourceId: row.resourceId,
                                          permissions: row.rolePermissions,
                                      }
                                  ),
                              ]
                    )
                })
            })
        }

        findAssignmentById(
            id: string
        ): ReturnType<RoleRepositoryShape['findAssignmentById']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* Effect.promise(async () => {
                    const [row] = await database.db
                        .select({
                            id: authzGrants.id,
                            subjectType: authzGrants.subjectType,
                            subjectId: authzGrants.subjectId,
                            roleId: authzGrants.roleId,
                            scopeType: authzGrants.scopeType,
                            scopeId: authzGrants.scopeId,
                            effect: authzGrants.effect,
                            expiresAt: authzGrants.expiresAt,
                            notBefore: authzGrants.notBefore,
                            conditionJson: authzGrants.condition,
                            conditionKind: authzGrantConditions.kind,
                            conditionParams: authzGrantConditions.params,
                            conditionReason: authzGrantConditions.reason,
                            createdAt: authzGrants.createdAt,
                            roleName: authzRoles.name,
                            roleLabel: authzRoles.label,
                            roleRank: authzRoles.rank,
                            roleScope: authzRoles.scopeKind,
                            resourceId: authzRoles.resourceId,
                            rolePermissions: authzRoles.permissions,
                        })
                        .from(authzGrants)
                        .innerJoin(
                            authzRoles,
                            eq(authzRoles.id, authzGrants.roleId)
                        )
                        .leftJoin(
                            authzGrantConditions,
                            eq(authzGrantConditions.grantId, authzGrants.id)
                        )
                        .where(
                            and(
                                eq(authzGrants.id, id),
                                isNull(authzGrants.revokedAt),
                                inArray(authzGrants.subjectType, [
                                    'user',
                                    'organization',
                                ])
                            )
                        )
                        .limit(1)
                    if (row?.roleId == null) return null
                    return assignmentRow(
                        { ...row, roleId: row.roleId },
                        {
                            name: row.roleName,
                            label: row.roleLabel,
                            rank: row.roleRank,
                            scopeKind: row.roleScope,
                            resourceId: row.resourceId,
                            permissions: row.rolePermissions,
                        }
                    )
                })
            })
        }

        assign(
            input: AssignmentInput
        ): ReturnType<RoleRepositoryShape['assign']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* Effect.promise(() =>
                    database.db.transaction(async (tx) => {
                        const [role] = await tx
                            .select()
                            .from(authzRoles)
                            .where(eq(authzRoles.id, input.roleId))
                            .limit(1)
                        if (role === undefined) return null

                        const effect = input.effect ?? 'allow'
                        const reason = input.reason ?? null
                        const typedCondition = input.condition ?? null
                        const conditionJson = grantConditionJson(
                            effect,
                            typedCondition,
                            reason
                        )

                        // Reassignment is a replace: one live grant per (subject, role).
                        await tx
                            .update(authzGrants)
                            .set({ revokedAt: new Date() })
                            .where(
                                and(
                                    eq(
                                        authzGrants.subjectType,
                                        input.subjectType
                                    ),
                                    eq(authzGrants.subjectId, input.subjectId),
                                    eq(authzGrants.roleId, input.roleId),
                                    isNull(authzGrants.revokedAt)
                                )
                            )
                        const [created] = await tx
                            .insert(authzGrants)
                            .values({
                                subjectType: input.subjectType,
                                subjectId: input.subjectId,
                                roleId: input.roleId,
                                effect,
                                scopeType: input.scope,
                                scopeId: input.scopeId,
                                condition: conditionJson,
                                source: 'manual',
                                grantedBy: input.grantedBy,
                                notBefore: input.notBefore ?? null,
                                expiresAt: input.expiresAt ?? null,
                            })
                            .returning()
                        if (created === undefined)
                            throw new Error('grant insert returned no row')

                        // The typed sibling row only exists when a predicate was supplied.
                        // A deny WITHOUT one still carries `{ reason }` on the grant, which
                        // is what the existing `authz_grants` CHECK requires.
                        if (typedCondition !== null) {
                            await tx.insert(authzGrantConditions).values({
                                grantId: created.id,
                                kind: typedCondition.kind,
                                params: { ...typedCondition.params },
                                reason,
                            })
                        }

                        await bumpAuthzEpoch(tx)
                        return assignmentRow(
                            {
                                ...created,
                                roleId: input.roleId,
                                conditionJson,
                                conditionKind: typedCondition?.kind ?? null,
                                conditionParams: typedCondition?.params ?? null,
                                conditionReason: reason,
                            },
                            {
                                name: role.name,
                                label: role.label,
                                rank: role.rank,
                                scopeKind: role.scopeKind,
                                resourceId: role.resourceId,
                                permissions: role.permissions,
                            }
                        )
                    })
                )
            })
        }

        unassign(id: string): ReturnType<RoleRepositoryShape['unassign']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* Effect.promise(() =>
                    database.db.transaction(async (tx) => {
                        const revoked = await tx
                            .update(authzGrants)
                            .set({ revokedAt: new Date() })
                            .where(
                                and(
                                    eq(authzGrants.id, id),
                                    isNull(authzGrants.revokedAt)
                                )
                            )
                            .returning({ id: authzGrants.id })
                        if (revoked.length === 0) return 'missing' as const
                        await bumpAuthzEpoch(tx)
                        return 'revoked' as const
                    })
                )
            })
        }

        revokeExternalGrant(
            id: string
        ): ReturnType<RoleRepositoryShape['revokeExternalGrant']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* Effect.promise(() =>
                    database.db.transaction(async (tx) => {
                        const [collaborator] = await tx
                            .delete(projectCollaborators)
                            .where(eq(projectCollaborators.id, id))
                            .returning({
                                projectId: projectCollaborators.projectId,
                                userId: projectCollaborators.userId,
                                role: projectCollaborators.role,
                            })
                        if (collaborator !== undefined) {
                            return {
                                grantKind: 'project_collaborator' as const,
                                subjectId: collaborator.userId,
                                role: collaborator.role,
                                projectId: collaborator.projectId,
                                scopeId: collaborator.projectId,
                            }
                        }

                        const [grant] = await tx
                            .select({
                                id: groupGrants.id,
                                groupId: groupGrants.groupId,
                                subjectType: groupGrants.subjectType,
                                subjectId: groupGrants.subjectId,
                                role: groupGrants.role,
                                projectId: groups.projectId,
                            })
                            .from(groupGrants)
                            .innerJoin(
                                groups,
                                eq(groups.id, groupGrants.groupId)
                            )
                            .where(eq(groupGrants.id, id))
                            .limit(1)
                        if (grant === undefined) return null

                        await tx
                            .delete(groupGrants)
                            .where(eq(groupGrants.id, id))

                        // Same mirror cleanup as removing a project root group grant:
                        // a user grant on the root also removes its legacy collaborator.
                        if (
                            grant.subjectType === 'user' &&
                            grant.projectId !== null
                        ) {
                            await tx
                                .delete(projectCollaborators)
                                .where(
                                    and(
                                        eq(
                                            projectCollaborators.projectId,
                                            grant.projectId
                                        ),
                                        eq(
                                            projectCollaborators.userId,
                                            grant.subjectId
                                        )
                                    )
                                )
                        }

                        return {
                            grantKind: 'group_grant' as const,
                            subjectId: grant.subjectId,
                            role: grant.role,
                            projectId: grant.projectId,
                            scopeId: grant.groupId,
                        }
                    })
                )
            })
        }

        projectRankContext(
            projectId: string,
            actorId: string
        ): ReturnType<RoleRepositoryShape['projectRankContext']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* Effect.promise(async () => {
                    const [row] = await database.db
                        .select({
                            ownerId: projects.ownerId,
                            actorRole: projectCollaborators.role,
                        })
                        .from(projects)
                        .leftJoin(
                            projectCollaborators,
                            and(
                                eq(projectCollaborators.projectId, projects.id),
                                eq(projectCollaborators.userId, actorId)
                            )
                        )
                        .where(eq(projects.id, projectId))
                        .limit(1)
                    if (row === undefined) return null
                    return {
                        ownerId: row.ownerId,
                        actorRole: row.actorRole ?? null,
                    }
                })
            })
        }

        serviceProjectId(
            serviceId: string
        ): ReturnType<RoleRepositoryShape['serviceProjectId']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* Effect.promise(async () => {
                    const [row] = await database.db
                        .select({ projectId: services.projectId })
                        .from(services)
                        .where(eq(services.id, serviceId))
                        .limit(1)
                    return row?.projectId ?? null
                })
            })
        }

        groupRankChain(
            groupId: string
        ): ReturnType<RoleRepositoryShape['groupRankChain']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* Effect.promise(async () => {
                    const nodes: GroupRankNode[] = []
                    const seen = new Set<string>()
                    let cursor: string | null = groupId
                    while (cursor !== null) {
                        if (seen.has(cursor))
                            return {
                                ok: false as const,
                                reason: 'cycle' as const,
                            }
                        if (nodes.length >= 64)
                            return {
                                ok: false as const,
                                reason: 'depth-exceeded' as const,
                            }
                        seen.add(cursor)
                        const [row] = await database.db
                            .select({
                                id: groups.id,
                                parentId: groups.parentId,
                                ownerId: groups.ownerId,
                                projectId: groups.projectId,
                            })
                            .from(groups)
                            .where(eq(groups.id, cursor))
                            .limit(1)
                        if (row === undefined)
                            return {
                                ok: false as const,
                                reason: 'missing' as const,
                            }
                        nodes.push(row)
                        // The project root declares projectId; stop there and never walk
                        // above the project boundary.
                        if (row.projectId !== null) break
                        cursor = row.parentId
                    }
                    return { ok: true as const, nodes }
                })
            })
        }

        actorGroupGrants(
            groupIds: readonly string[],
            actorId: string,
            roleNames: readonly string[]
        ): ReturnType<RoleRepositoryShape['actorGroupGrants']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* Effect.promise(async () => {
                    if (groupIds.length === 0) return []
                    const subjectClause =
                        roleNames.length === 0
                            ? and(
                                  eq(groupGrants.subjectType, 'user'),
                                  eq(groupGrants.subjectId, actorId)
                              )
                            : or(
                                  and(
                                      eq(groupGrants.subjectType, 'user'),
                                      eq(groupGrants.subjectId, actorId)
                                  ),
                                  and(
                                      eq(groupGrants.subjectType, 'role'),
                                      inArray(groupGrants.subjectId, [
                                          ...roleNames,
                                      ])
                                  )
                              )
                    const rows = await database.db
                        .select({
                            id: groupGrants.id,
                            groupId: groupGrants.groupId,
                            subjectType: groupGrants.subjectType,
                            subjectId: groupGrants.subjectId,
                            role: groupGrants.role,
                        })
                        .from(groupGrants)
                        .where(
                            and(
                                inArray(groupGrants.groupId, [...groupIds]),
                                subjectClause
                            )
                        )
                    return rows.map((row): ActorGroupGrant => ({
                        id: row.id,
                        groupId: row.groupId,
                        subjectType:
                            row.subjectType === 'role' ? 'role' : 'user',
                        subjectId: row.subjectId,
                        role: row.role,
                    }))
                })
            })
        }

        findExternalGrant(
            id: string
        ): ReturnType<RoleRepositoryShape['findExternalGrant']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* Effect.promise(async () => {
                    const [collaborator] = await database.db
                        .select({
                            projectId: projectCollaborators.projectId,
                            userId: projectCollaborators.userId,
                            role: projectCollaborators.role,
                        })
                        .from(projectCollaborators)
                        .where(eq(projectCollaborators.id, id))
                        .limit(1)
                    if (collaborator !== undefined) {
                        return {
                            grantKind: 'project_collaborator' as const,
                            id,
                            projectId: collaborator.projectId,
                            userId: collaborator.userId,
                            role: collaborator.role,
                        }
                    }
                    const [grant] = await database.db
                        .select({
                            id: groupGrants.id,
                            groupId: groupGrants.groupId,
                            subjectType: groupGrants.subjectType,
                            subjectId: groupGrants.subjectId,
                            role: groupGrants.role,
                            projectId: groups.projectId,
                        })
                        .from(groupGrants)
                        .innerJoin(groups, eq(groups.id, groupGrants.groupId))
                        .where(eq(groupGrants.id, id))
                        .limit(1)
                    if (grant === undefined) return null
                    return {
                        grantKind: 'group_grant' as const,
                        id: grant.id,
                        groupId: grant.groupId,
                        projectId: grant.projectId,
                        subjectType: grant.subjectType,
                        subjectId: grant.subjectId,
                        role: grant.role,
                    }
                })
            })
        }

        groupChain(
            groupId: string,
            maxDepth = 8
        ): ReturnType<RoleRepositoryShape['groupChain']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* Effect.promise(async () => {
                    const cap = Math.max(1, Math.min(maxDepth, 8))
                    const ids: string[] = []
                    const seen = new Set<string>()
                    let cursor: string = groupId
                    let organizationId: string | null | undefined
                    for (;;) {
                        // A cycle, a missing row, an over-deep chain or an
                        // unattached root leaves the project root unresolved:
                        // omit every group grant from this chain (fail closed).
                        if (seen.has(cursor) || ids.length >= cap) return []
                        seen.add(cursor)
                        const [row] = await database.db
                            .select({
                                parentId: groups.parentId,
                                projectId: groups.projectId,
                                organizationId: groups.organizationId,
                            })
                            .from(groups)
                            .where(eq(groups.id, cursor))
                            .limit(1)
                        if (row === undefined) return []
                        if (organizationId === undefined)
                            organizationId = row.organizationId
                        else if (organizationId !== row.organizationId)
                            return []
                        ids.push(cursor)
                        if (row.projectId !== null) {
                            const [project] = await database.db
                                .select({
                                    organizationId: projects.organizationId,
                                })
                                .from(projects)
                                .where(eq(projects.id, row.projectId))
                                .limit(1)
                            if (project?.organizationId !== organizationId)
                                return []
                            return ids
                        }
                        if (row.parentId === null) return []
                        cursor = row.parentId
                    }
                })
            })
        }

        projectRootGroupId(
            projectId: string
        ): ReturnType<RoleRepositoryShape['projectRootGroupId']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* Effect.promise(async () => {
                    const [row] = await database.db
                        .select({ id: groups.id })
                        .from(groups)
                        .innerJoin(projects, eq(projects.id, groups.projectId))
                        .where(
                            and(
                                eq(groups.projectId, projectId),
                                eq(
                                    groups.organizationId,
                                    projects.organizationId
                                )
                            )
                        )
                        .limit(1)
                    return row?.id ?? null
                })
            })
        }

        listTemplates(
            scope?: ScopeKind
        ): ReturnType<RoleRepositoryShape['listTemplates']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* Effect.promise(async () => {
                    const rows = await database.db
                        .select()
                        .from(authzRoleTemplates)
                        .where(
                            scope === undefined
                                ? undefined
                                : eq(authzRoleTemplates.scopeKind, scope)
                        )
                    return rows.map(templateRow)
                })
            })
        }

        findTemplateBySlug(
            slug: string
        ): ReturnType<RoleRepositoryShape['findTemplateBySlug']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* Effect.promise(async () => {
                    const [row] = await database.db
                        .select()
                        .from(authzRoleTemplates)
                        .where(eq(authzRoleTemplates.slug, slug))
                        .limit(1)
                    return row === undefined ? null : templateRow(row)
                })
            })
        }

        seedTemplates(
            rows: readonly RoleTemplateSeedRow[]
        ): ReturnType<RoleRepositoryShape['seedTemplates']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* Effect.promise(() =>
                    upsertRoleTemplates(database.db, rows)
                )
            })
        }

        listSubjectGrants(
            subjectId: string
        ): ReturnType<RoleRepositoryShape['listSubjectGrants']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* Effect.promise(async () => {
                    const rows = await database.db
                        .select({
                            id: authzGrants.id,
                            roleId: authzGrants.roleId,
                            roleName: authzRoles.name,
                            roleScope: authzRoles.scopeKind,
                            rolePermissions: authzRoles.permissions,
                            permissions: authzGrants.permissions,
                            scopeType: authzGrants.scopeType,
                            scopeId: authzGrants.scopeId,
                            scopeSelector: authzGrants.scopeSelector,
                            effect: authzGrants.effect,
                            expiresAt: authzGrants.expiresAt,
                            notBefore: authzGrants.notBefore,
                            conditionJson: authzGrants.condition,
                            conditionKind: authzGrantConditions.kind,
                            conditionParams: authzGrantConditions.params,
                            conditionReason: authzGrantConditions.reason,
                            createdAt: authzGrants.createdAt,
                        })
                        .from(authzGrants)
                        .leftJoin(
                            authzRoles,
                            eq(authzRoles.id, authzGrants.roleId)
                        )
                        .leftJoin(
                            authzGrantConditions,
                            eq(authzGrantConditions.grantId, authzGrants.id)
                        )
                        .where(
                            and(
                                eq(authzGrants.subjectType, 'user'),
                                eq(authzGrants.subjectId, subjectId),
                                isNull(authzGrants.revokedAt)
                            )
                        )
                        .orderBy(desc(authzGrants.createdAt))

                    return rows.map((row): SubjectGrantRow => {
                        const effect = row.effect === 'deny' ? 'deny' : 'allow'
                        const typed = parseGrantCondition(row, effect)
                        return {
                            id: row.id,
                            roleId: row.roleId,
                            roleName: row.roleName,
                            roleScope: row.roleScope,
                            permissions: [
                                ...(row.rolePermissions ??
                                    row.permissions ??
                                    []),
                            ],
                            scope: row.scopeType,
                            scopeId: row.scopeId,
                            effect,
                            expiresAt: row.expiresAt,
                            notBefore: row.notBefore,
                            condition: typed,
                            scopeSelector: row.scopeSelector ?? null,
                            createdAt: row.createdAt,
                        }
                    })
                })
            })
        }

        listSubjectGroupGrants(
            subjectId: string,
            roleNames: readonly string[]
        ): ReturnType<RoleRepositoryShape['listSubjectGroupGrants']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* Effect.promise(async () => {
                    // With no role names there is no role clause at all: an empty
                    // `IN ()` would be invalid SQL, and it would ask for nothing.
                    const condition =
                        roleNames.length === 0
                            ? and(
                                  eq(groupGrants.subjectType, 'user'),
                                  eq(groupGrants.subjectId, subjectId)
                              )
                            : or(
                                  and(
                                      eq(groupGrants.subjectType, 'user'),
                                      eq(groupGrants.subjectId, subjectId)
                                  ),
                                  and(
                                      eq(groupGrants.subjectType, 'role'),
                                      inArray(groupGrants.subjectId, [
                                          ...roleNames,
                                      ])
                                  )
                              )
                    const rows = await database.db
                        .select({
                            grantId: groupGrants.id,
                            groupId: groupGrants.groupId,
                            groupName: groups.name,
                            role: groupGrants.role,
                            subjectType: groupGrants.subjectType,
                            subjectId: groupGrants.subjectId,
                        })
                        .from(groupGrants)
                        .innerJoin(groups, eq(groups.id, groupGrants.groupId))
                        .where(condition)
                        .orderBy(groups.name, groupGrants.role)
                    return rows.map((row): GroupGrantRecord => ({
                        grantId: row.grantId,
                        groupId: row.groupId,
                        groupName: row.groupName,
                        role: row.role,
                        subjectType:
                            row.subjectType === 'role' ? 'role' : 'user',
                        subjectId: row.subjectId,
                    }))
                })
            })
        }

        listNodeInventory(): ReturnType<
            RoleRepositoryShape['listNodeInventory']
        > {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* Effect.promise(
                    async (): Promise<NodeInventoryResult> => {
                        try {
                            const rows = await database.db
                                .select({
                                    nodeId: clusterNodes.nodeId,
                                    labels: clusterNodes.labels,
                                    status: clusterNodes.status,
                                    healthy: clusterNodes.healthy,
                                })
                                .from(clusterNodes)
                                .where(
                                    and(
                                        eq(clusterNodes.status, 'active'),
                                        eq(clusterNodes.healthy, true)
                                    )
                                )
                            return {
                                ok: true,
                                nodes: rows
                                    .filter(
                                        (row) =>
                                            row.status === 'active' &&
                                            row.healthy &&
                                            typeof row.nodeId === 'string' &&
                                            row.nodeId.length > 0
                                    )
                                    .map((row) => ({
                                        nodeId: row.nodeId,
                                        labels: row.labels ?? null,
                                    })),
                            }
                        } catch (cause) {
                            return {
                                ok: false,
                                reason:
                                    cause instanceof Error
                                        ? cause.message
                                        : String(cause),
                            }
                        }
                    }
                )
            })
        }

        appendDecisions(
            entries: readonly NewDecisionRow[]
        ): ReturnType<RoleRepositoryShape['appendDecisions']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* Effect.promise(() =>
                    database.db.transaction(async (tx) => {
                        if (entries.length > 0) {
                            await tx.insert(authzDecisions).values(
                                entries.map((entry) => ({
                                    ...entry,
                                }))
                            )
                        }
                        // Retention and the append commit together: a reader never sees an
                        // over-window table, and a failed prune cannot leave the append alone
                        // (the transaction rolls both back).
                        const [row] = await tx
                            .select({ value: max(authzDecisions.id) })
                            .from(authzDecisions)
                        const cutoff = retentionCutoff(row?.value ?? 0)
                        if (cutoff !== null) {
                            await tx
                                .delete(authzDecisions)
                                .where(lte(authzDecisions.id, cutoff))
                        }
                    })
                )
            })
        }

        recentDecisions(
            limit: number
        ): ReturnType<RoleRepositoryShape['recentDecisions']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* Effect.promise(async () => {
                    const rows = await database.db
                        .select()
                        .from(authzDecisions)
                        .orderBy(
                            desc(authzDecisions.at),
                            desc(authzDecisions.id)
                        )
                        .limit(limit)
                    return rows.map((row): RoleDecisionRow => ({
                        id: row.id,
                        at: row.at,
                        actorKind: row.actorKind,
                        actorId: row.actorId,
                        actorRole: row.actorRole,
                        permission: row.permission,
                        resource: row.resource,
                        action: row.action,
                        scopeKind: row.scopeKind,
                        scopeId: row.scopeId,
                        decision: row.decision,
                        mode: row.mode,
                        enforced: row.enforced,
                        wouldStatus: row.wouldStatus,
                        reason: row.reason,
                        undeclared: row.undeclared,
                        correlationId: row.correlationId,
                    }))
                })
            })
        }

        userRole(userId: string): ReturnType<RoleRepositoryShape['userRole']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* Effect.promise(async () => {
                    const [row] = await database.db
                        .select({ role: user.role })
                        .from(user)
                        .where(eq(user.id, userId))
                        .limit(1)
                    return row?.role ?? null
                })
            })
        }

        /**
         * Loads the authorization snapshot: the epoch FIRST, then the roles and assignments.
         *
         * Order matters: a write bumps the epoch in the same transaction as the role row, so an
         * epoch read before a concurrent commit yields a snapshot stamped with the OLD epoch and
         * the next check reloads it. Reading roles first could stamp new permissions with an old
         * epoch that never changes again.
         */
        loadCatalogue(): ReturnType<RoleRepositoryShape['loadCatalogue']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* Effect.promise(async () => {
                    const [epochRow] = await database.db
                        .select()
                        .from(authzEpoch)
                        .where(eq(authzEpoch.id, 'global'))
                        .limit(1)
                    const now = new Date()
                    const [builtIn, custom, grants] = await Promise.all([
                        database.db
                            .select({
                                name: roles.name,
                                permissions: roles.permissions,
                            })
                            .from(roles)
                            .where(eq(roles.scope, 'platform')),
                        database.db.select().from(authzRoles),
                        database.db
                            .select({
                                id: authzGrants.id,
                                subjectType: authzGrants.subjectType,
                                subjectId: authzGrants.subjectId,
                                roleId: authzGrants.roleId,
                                scopeType: authzGrants.scopeType,
                                scopeId: authzGrants.scopeId,
                                scopeSelector: authzGrants.scopeSelector,
                                effect: authzGrants.effect,
                                conditionJson: authzGrants.condition,
                                conditionKind: authzGrantConditions.kind,
                                conditionParams: authzGrantConditions.params,
                                conditionReason: authzGrantConditions.reason,
                            })
                            .from(authzGrants)
                            .leftJoin(
                                authzGrantConditions,
                                eq(authzGrantConditions.grantId, authzGrants.id)
                            )
                            .where(
                                and(
                                    isNull(authzGrants.revokedAt),
                                    or(
                                        isNull(authzGrants.expiresAt),
                                        gt(authzGrants.expiresAt, now)
                                    ),
                                    or(
                                        isNull(authzGrants.notBefore),
                                        lte(authzGrants.notBefore, now)
                                    )
                                )
                            ),
                    ])
                    const builtInNames = new Set(builtIn.map((row) => row.name))
                    const customByName = new Map(
                        custom.flatMap((row) =>
                            row.name in SYSTEM_ROLES_TABLE ||
                            builtInNames.has(row.name)
                                ? []
                                : [[row.name, row] as const]
                        )
                    )
                    const nameById = new Map(
                        [...customByName.entries()].map(([name, row]) => [
                            row.id,
                            name,
                        ])
                    )
                    let nodes: readonly NodeInventoryEntry[] | null = null
                    let inventoryUnavailableReason: string | null = null
                    if (
                        grants.some((row) => row.scopeType === 'node_selector')
                    ) {
                        try {
                            const nodeRows = await database.db
                                .select({
                                    nodeId: clusterNodes.nodeId,
                                    labels: clusterNodes.labels,
                                    status: clusterNodes.status,
                                    healthy: clusterNodes.healthy,
                                })
                                .from(clusterNodes)
                                .where(
                                    and(
                                        eq(clusterNodes.status, 'active'),
                                        eq(clusterNodes.healthy, true)
                                    )
                                )
                            nodes = nodeRows
                                .filter(
                                    (row) =>
                                        row.status === 'active' &&
                                        row.healthy &&
                                        typeof row.nodeId === 'string' &&
                                        row.nodeId.length > 0
                                )
                                .map((row) => ({
                                    nodeId: row.nodeId,
                                    labels: row.labels ?? null,
                                }))
                        } catch (cause) {
                            nodes = null
                            inventoryUnavailableReason =
                                cause instanceof Error
                                    ? cause.message
                                    : String(cause)
                        }
                    }
                    const { assignments, violations } = catalogueAssignments({
                        rows: grants,
                        roleNameById: nameById,
                        nodes,
                        inventoryUnavailableReason,
                    })
                    return {
                        epoch: epochRow?.value ?? 1,
                        roles: [
                            ...builtIn.map((row) => ({
                                name: row.name,
                                permissions: [...row.permissions],
                                scope: 'platform' as const,
                                resourceId: null,
                            })),
                            ...[...customByName.values()].map((row) => ({
                                name: row.name,
                                permissions: [...row.permissions],
                                scope: row.scopeKind,
                                resourceId: row.resourceId,
                            })),
                        ],
                        assignments,
                        ...(violations.length === 0 ? {} : { violations }),
                    }
                })
            })
        }
    }
}
