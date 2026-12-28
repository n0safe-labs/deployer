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
import type { EffectDrizzleQueryError } from 'drizzle-orm/effect-core'
import { Context, Effect } from 'effect'

import {
    SYSTEM_ROLES_TABLE,
    roleContentHash,
    type ScopeKind,
} from '@deployer/auth/authz'
import type {
    CatalogueAssignment,
    CatalogueRole,
} from '@deployer/auth/permissions'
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
    DatabasePort,
    StorageFailure,
    databaseTransaction,
    storage,
    type DatabaseShape,
} from '@deployer/shared/core/modules/database/storage'

import { conditionSummary } from './effective-access'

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
    readonly permissions: string[]
    /** Live custom assignments, plus the accounts holding a built-in role. */
    readonly assignedCount: number
    /** `legacy` is a custom row in the old `roles` table: editable, but not scope-aware. */
    readonly source: 'builtin' | 'legacy' | 'custom'
}

/** A role without its generated id: what the seed and a custom-role editor write. */
export type RoleSeedRow = Omit<
    RoleRow,
    'id' | 'resourceId' | 'assignedCount' | 'source'
> & { readonly resourceId?: string | null }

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
    readonly kind: 'owner' | 'environment' | 'time' | 'ip'
    readonly params: Readonly<Record<string, unknown>>
    readonly summary: string
}

/** A live custom-role assignment. */
export type RoleAssignmentRow = {
    readonly id: string
    readonly subjectType: 'user' | 'organization'
    readonly subjectId: string
    readonly roleId: string
    readonly roleName: string
    readonly roleLabel: string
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
    readonly scope: ScopeKind
    readonly scopeId: string | null
    readonly effect: 'allow' | 'deny'
    readonly expiresAt: Date | null
    readonly notBefore: Date | null
    readonly condition: {
        readonly kind: 'owner' | 'environment' | 'time' | 'ip'
        readonly params: Readonly<Record<string, unknown>>
        readonly reason: string | null
    } | null
    readonly createdAt: Date
}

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
        readonly kind: 'owner' | 'environment' | 'time' | 'ip'
        readonly params: Readonly<Record<string, unknown>>
    } | null
    readonly reason?: string | null
}

export type RoleRepositoryShape = {
    readonly list: (
        scope?: ScopeKind
    ) => Effect.Effect<RoleRow[], StorageFailure, DatabasePort>
    /** Whether `name` is a platform role this deployment knows (built-in or custom). */
    readonly isKnownPlatformRole: (
        name: string
    ) => Effect.Effect<boolean, StorageFailure, DatabasePort>
    /** Upsert on `(scope, name)`: re-seeding refreshes the built-in roles and never duplicates one. */
    readonly seed: (
        rows: readonly RoleSeedRow[]
    ) => Effect.Effect<void, StorageFailure, DatabasePort>
    readonly findById: (
        id: string
    ) => Effect.Effect<RoleRow | null, StorageFailure, DatabasePort>
    /** The platform role a `user.role` string names, built-in or custom, with its permissions. */
    readonly findPlatformByName: (
        name: string
    ) => Effect.Effect<RoleRow | null, StorageFailure, DatabasePort>
    readonly findByName: (
        name: string
    ) => Effect.Effect<RoleRow | null, StorageFailure, DatabasePort>
    readonly create: (
        row: RoleSeedRow
    ) => Effect.Effect<RoleRow, StorageFailure, DatabasePort>
    readonly update: (
        id: string,
        patch: RolePatch
    ) => Effect.Effect<RoleRow | null, StorageFailure, DatabasePort>
    /**
     * `deleted` when the row went, `held` when an account or a live assignment still uses it,
     * `missing` when there was no such role.
     */
    readonly delete: (
        id: string
    ) => Effect.Effect<
        'deleted' | 'held' | 'missing',
        StorageFailure,
        DatabasePort
    >
    readonly countLiveAssignments: (
        roleId: string
    ) => Effect.Effect<number, StorageFailure, DatabasePort>
    readonly countUsersWithRole: (
        name: string
    ) => Effect.Effect<number, StorageFailure, DatabasePort>
    /** Every live assignment, optionally narrowed. */
    readonly listAssignments: (
        filter?: AssignmentFilter
    ) => Effect.Effect<RoleAssignmentRow[], StorageFailure, DatabasePort>
    readonly findAssignmentById: (
        id: string
    ) => Effect.Effect<RoleAssignmentRow | null, StorageFailure, DatabasePort>
    /** Idempotent replace: the subject's existing live grant of the same role is revoked. */
    readonly assign: (
        input: AssignmentInput
    ) => Effect.Effect<RoleAssignmentRow | null, StorageFailure, DatabasePort>
    readonly unassign: (
        id: string
    ) => Effect.Effect<'revoked' | 'missing', StorageFailure, DatabasePort>
    /** Role templates, optionally narrowed to one stored scope. */
    readonly listTemplates: (
        scope?: ScopeKind
    ) => Effect.Effect<RoleTemplateRow[], StorageFailure, DatabasePort>
    readonly findTemplateBySlug: (
        slug: string
    ) => Effect.Effect<RoleTemplateRow | null, StorageFailure, DatabasePort>
    /** Upsert on `slug`; a template edit does not change a decision, so no epoch bump. */
    readonly seedTemplates: (
        rows: readonly RoleTemplateSeedRow[]
    ) => Effect.Effect<void, StorageFailure, DatabasePort>
    /** Every live grant of a subject, role-backed or direct, with condition and expiry. */
    readonly listSubjectGrants: (
        subjectId: string
    ) => Effect.Effect<SubjectGrantRow[], StorageFailure, DatabasePort>
    /** Append decisions and prune the oldest beyond `DECISION_LOG_LIMIT`, in one transaction. */
    readonly appendDecisions: (
        entries: readonly NewDecisionRow[]
    ) => Effect.Effect<void, StorageFailure, DatabasePort>
    /** Newest decisions first, bounded by `limit`. */
    readonly recentDecisions: (
        limit: number
    ) => Effect.Effect<RoleDecisionRow[], StorageFailure, DatabasePort>
    /** The account's stored platform role, or null when it does not exist. */
    readonly userRole: (
        userId: string
    ) => Effect.Effect<string | null, StorageFailure, DatabasePort>
    /** Every platform role with its permissions, for the authorization snapshot (`SEC-055`). */
    readonly loadCatalogue: () => Effect.Effect<
        {
            epoch: number
            roles: CatalogueRole[]
            assignments: CatalogueAssignment[]
        },
        StorageFailure,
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
export function upsertRoles(
    database: DatabaseShape,
    rows: readonly RoleSeedRow[]
): Effect.Effect<void, StorageFailure> {
    if (rows.length === 0) return Effect.void
    return databaseTransaction(database, (tx) =>
        Effect.gen(function* () {
            yield* tx
                .insert(roles)
                .values(
                    rows.map(({ resourceId: _resourceId, ...row }) => ({
                        ...row,
                        permissions: [...row.permissions],
                    }))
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
            yield* bumpAuthzEpoch(tx)
        })
    )
}

/**
 * Bump the authorization epoch, in whatever transaction the caller is in.
 *
 * A role write and the epoch bump must COMMIT TOGETHER. Written separately, an update that
 * commits and a bump that does not leaves every process's permission snapshot pinned at the old
 * epoch: the change is stored but no reader ever reloads, and the cache outlives the edit it was
 * built for. The bump is monotonic in SQL (`value + 1`), so two concurrent bumps both land.
 */
export function bumpAuthzEpoch(
    db: Pick<DatabaseShape['db'], 'insert'>
): Effect.Effect<void, EffectDrizzleQueryError> {
    return db
        .insert(authzEpoch)
        .values({ id: 'global', value: 1 })
        .onConflictDoUpdate({
            target: authzEpoch.id,
            set: { value: sql`${authzEpoch.value} + 1`, updatedAt: new Date() },
        })
        .pipe(Effect.asVoid)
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
        readonly kind: 'owner' | 'environment' | 'time' | 'ip'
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

const CONDITION_KINDS: ReadonlySet<string> = new Set([
    'owner',
    'environment',
    'time',
    'ip',
])

function isConditionKind(
    value: unknown
): value is 'owner' | 'environment' | 'time' | 'ip' {
    return typeof value === 'string' && CONDITION_KINDS.has(value)
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

type ConditionColumns = {
    readonly conditionJson: unknown
    readonly conditionKind: string | null
    readonly conditionParams: unknown
    readonly conditionReason: string | null
}

/** The typed condition of a joined grant row, from the sibling row or the JSONB fallback. */
function typedConditionOf(row: ConditionColumns): {
    readonly kind: 'owner' | 'environment' | 'time' | 'ip'
    readonly params: Readonly<Record<string, unknown>>
    readonly reason: string | null
} | null {
    if (isConditionKind(row.conditionKind)) {
        return {
            kind: row.conditionKind,
            params: isRecord(row.conditionParams) ? row.conditionParams : {},
            reason: row.conditionReason,
        }
    }
    if (isRecord(row.conditionJson)) {
        const kind = row.conditionJson.kind
        if (isConditionKind(kind)) {
            return {
                kind,
                params: Object.fromEntries(
                    Object.entries(row.conditionJson).filter(
                        ([key]) => key !== 'kind' && key !== 'reason'
                    )
                ),
                reason:
                    typeof row.conditionJson.reason === 'string'
                        ? row.conditionJson.reason
                        : null,
            }
        }
    }
    return null
}

/** The display form of a joined grant row's typed condition. */
function conditionOf(row: ConditionColumns): RoleAssignmentCondition | null {
    const typed = typedConditionOf(row)
    if (typed === null) return null
    const condition = { kind: typed.kind, params: typed.params }
    return {
        ...condition,
        summary: conditionSummary(condition) ?? 'condition',
    }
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
        roleScope: role.scopeKind as ScopeKind,
        resourceId: role.resourceId,
        rolePermissions: [...role.permissions],
        scope: row.scopeType as ScopeKind,
        scopeId: row.scopeId,
        effect: row.effect === 'deny' ? 'deny' : 'allow',
        expiresAt: row.expiresAt,
        notBefore: row.notBefore,
        condition: conditionOf(row),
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
export function upsertRoleTemplates(
    database: DatabaseShape,
    rows: readonly RoleTemplateSeedRow[]
): Effect.Effect<void, StorageFailure> {
    if (rows.length === 0) return Effect.void
    return storage(database, (db) =>
        Effect.gen(function* () {
            yield* db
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
        })
    )
}

/**
 * Active (non-banned) humans holding `role`, for the boot invariant (`SEC-081`).
 *
 * `user.role` is the projection the authz snapshot reads; a banned owner does not count because they cannot sign in to
 * recover anything. Kept beside `upsertRoles` so the seed and the check read the same table without a service hop.
 */
export function countActiveUsersWithRole(
    database: DatabaseShape,
    role: string
): Effect.Effect<number, StorageFailure> {
    return storage(database, (db) =>
        Effect.gen(function* () {
            const [row] = yield* db
                .select({ value: count() })
                .from(user)
                .where(
                    and(
                        eq(user.role, role),
                        or(eq(user.banned, false), isNull(user.banned))
                    )
                )
            return row?.value ?? 0
        })
    )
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
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [builtIn] = yield* db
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
                        const [custom] = yield* db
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
                )
            })
        }

        list(scope?: ScopeKind): ReturnType<RoleRepositoryShape['list']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [
                            builtInRows,
                            customRows,
                            assignmentCounts,
                            userCounts,
                        ] = yield* Effect.all([
                            db.select().from(roles),
                            db.select().from(authzRoles),
                            db
                                .select({
                                    roleId: authzGrants.roleId,
                                    value: count(),
                                })
                                .from(authzGrants)
                                .where(isNull(authzGrants.revokedAt))
                                .groupBy(authzGrants.roleId),
                            db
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
                            userCounts.map(
                                (row) => [row.role, row.value] as const
                            )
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
                                (row) =>
                                    scope === undefined || row.scope === scope
                            )
                            .sort(
                                (left, right) =>
                                    left.scope.localeCompare(right.scope) ||
                                    right.rank - left.rank ||
                                    left.name.localeCompare(right.name)
                            )
                    })
                )
            })
        }

        seed(
            rows: readonly RoleSeedRow[]
        ): ReturnType<RoleRepositoryShape['seed']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                yield* upsertRoles(database, rows)
            })
        }

        findById(id: string): ReturnType<RoleRepositoryShape['findById']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [builtIn] = yield* db
                            .select()
                            .from(roles)
                            .where(eq(roles.id, id))
                            .limit(1)
                        if (builtIn !== undefined) return toBuiltInRow(builtIn)
                        const [custom] = yield* db
                            .select()
                            .from(authzRoles)
                            .where(eq(authzRoles.id, id))
                            .limit(1)
                        return custom === undefined
                            ? null
                            : toCustomRow(custom)
                    })
                )
            })
        }

        findPlatformByName(
            name: string
        ): ReturnType<RoleRepositoryShape['findPlatformByName']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [builtIn] = yield* db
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
                        const [custom] = yield* db
                            .select()
                            .from(authzRoles)
                            .where(
                                and(
                                    eq(authzRoles.scopeKind, 'platform'),
                                    eq(authzRoles.name, name)
                                )
                            )
                            .limit(1)
                        return custom === undefined
                            ? null
                            : toCustomRow(custom)
                    })
                )
            })
        }

        findByName(
            name: string
        ): ReturnType<RoleRepositoryShape['findByName']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [builtIn] = yield* db
                            .select()
                            .from(roles)
                            .where(eq(roles.name, name))
                            .limit(1)
                        if (builtIn !== undefined) return toBuiltInRow(builtIn)
                        const [custom] = yield* db
                            .select()
                            .from(authzRoles)
                            .where(eq(authzRoles.name, name))
                            .limit(1)
                        return custom === undefined
                            ? null
                            : toCustomRow(custom)
                    })
                )
            })
        }

        create(row: RoleSeedRow): ReturnType<RoleRepositoryShape['create']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* databaseTransaction(database, (tx) =>
                    Effect.gen(function* () {
                        const [created] = yield* tx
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
                                rank: row.rank,
                                label: row.label,
                                description: row.description,
                                color: row.color,
                            })
                            .returning()
                        if (created === undefined)
                            return yield* new StorageFailure({
                                cause: new Error(
                                    'role insert returned no row'
                                ),
                            })
                        // The row and its epoch bump are one commit (see `bumpAuthzEpoch`).
                        yield* bumpAuthzEpoch(tx)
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
                return yield* databaseTransaction(database, (tx) =>
                    Effect.gen(function* () {
                        const [custom] = yield* tx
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
                            const [updated] = yield* tx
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
                            yield* bumpAuthzEpoch(tx)
                            return toCustomRow(updated)
                        }

                        const [builtIn] = yield* tx
                            .select()
                            .from(roles)
                            .where(eq(roles.id, id))
                            .limit(1)
                        if (builtIn === undefined) return null
                        const [updated] = yield* tx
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
                        yield* bumpAuthzEpoch(tx)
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
                return yield* databaseTransaction(database, (tx) =>
                    Effect.gen(function* () {
                        const deletedCustom = yield* tx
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
                            yield* bumpAuthzEpoch(tx)
                            return 'deleted' as const
                        }
                        const [custom] = yield* tx
                            .select({ id: authzRoles.id })
                            .from(authzRoles)
                            .where(eq(authzRoles.id, id))
                            .limit(1)
                        if (custom !== undefined) return 'held' as const

                        const deletedBuiltIn = yield* tx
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
                            yield* bumpAuthzEpoch(tx)
                            return 'deleted' as const
                        }
                        const [builtIn] = yield* tx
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
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [row] = yield* db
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
                )
            })
        }

        countUsersWithRole(
            name: string
        ): ReturnType<RoleRepositoryShape['countUsersWithRole']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [row] = yield* db
                            .select({ value: count() })
                            .from(user)
                            .where(eq(user.role, name))
                        return row?.value ?? 0
                    })
                )
            })
        }

        listAssignments(
            filter: AssignmentFilter = {}
        ): ReturnType<RoleRepositoryShape['listAssignments']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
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
                            conditions.push(
                                eq(authzGrants.roleId, filter.roleId)
                            )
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
                            conditions.push(
                                eq(authzGrants.scopeId, filter.scopeId)
                            )

                        const rows = yield* db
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
                                              scopeKind: row.roleScope,
                                              resourceId: row.resourceId,
                                              permissions: row.rolePermissions,
                                          }
                                      ),
                                  ]
                        )
                    })
                )
            })
        }

        findAssignmentById(
            id: string
        ): ReturnType<RoleRepositoryShape['findAssignmentById']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [row] = yield* db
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
                                scopeKind: row.roleScope,
                                resourceId: row.resourceId,
                                permissions: row.rolePermissions,
                            }
                        )
                    })
                )
            })
        }

        assign(
            input: AssignmentInput
        ): ReturnType<RoleRepositoryShape['assign']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* databaseTransaction(database, (tx) =>
                    Effect.gen(function* () {
                        const [role] = yield* tx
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
                        yield* tx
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
                        const [created] = yield* tx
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
                            return yield* new StorageFailure({
                                cause: new Error(
                                    'grant insert returned no row'
                                ),
                            })

                        // The typed sibling row only exists when a predicate was supplied.
                        // A deny WITHOUT one still carries `{ reason }` on the grant, which
                        // is what the existing `authz_grants` CHECK requires.
                        if (typedCondition !== null) {
                            yield* tx.insert(authzGrantConditions).values({
                                grantId: created.id,
                                kind: typedCondition.kind,
                                params: { ...typedCondition.params },
                                reason,
                            })
                        }

                        yield* bumpAuthzEpoch(tx)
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
                return yield* databaseTransaction(database, (tx) =>
                    Effect.gen(function* () {
                        const revoked = yield* tx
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
                        yield* bumpAuthzEpoch(tx)
                        return 'revoked' as const
                    })
                )
            })
        }

        listTemplates(
            scope?: ScopeKind
        ): ReturnType<RoleRepositoryShape['listTemplates']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .select()
                            .from(authzRoleTemplates)
                            .where(
                                scope === undefined
                                    ? undefined
                                    : eq(authzRoleTemplates.scopeKind, scope)
                            )
                        return rows.map(templateRow)
                    })
                )
            })
        }

        findTemplateBySlug(
            slug: string
        ): ReturnType<RoleRepositoryShape['findTemplateBySlug']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [row] = yield* db
                            .select()
                            .from(authzRoleTemplates)
                            .where(eq(authzRoleTemplates.slug, slug))
                            .limit(1)
                        return row === undefined ? null : templateRow(row)
                    })
                )
            })
        }

        seedTemplates(
            rows: readonly RoleTemplateSeedRow[]
        ): ReturnType<RoleRepositoryShape['seedTemplates']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                yield* upsertRoleTemplates(database, rows)
            })
        }

        listSubjectGrants(
            subjectId: string
        ): ReturnType<RoleRepositoryShape['listSubjectGrants']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
                            .select({
                                id: authzGrants.id,
                                roleId: authzGrants.roleId,
                                roleName: authzRoles.name,
                                roleScope: authzRoles.scopeKind,
                                rolePermissions: authzRoles.permissions,
                                permissions: authzGrants.permissions,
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
                            const typed = typedConditionOf(row)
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
                                scope: row.scopeType as ScopeKind,
                                scopeId: row.scopeId,
                                effect:
                                    row.effect === 'deny' ? 'deny' : 'allow',
                                expiresAt: row.expiresAt,
                                notBefore: row.notBefore,
                                condition: typed,
                                createdAt: row.createdAt,
                            }
                        })
                    })
                )
            })
        }

        appendDecisions(
            entries: readonly NewDecisionRow[]
        ): ReturnType<RoleRepositoryShape['appendDecisions']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* databaseTransaction(database, (tx) =>
                    Effect.gen(function* () {
                        if (entries.length > 0) {
                            yield* tx.insert(authzDecisions).values(
                                entries.map((entry) => ({
                                    ...entry,
                                }))
                            )
                        }
                        // Retention and the append commit together: a reader never sees an
                        // over-window table, and a failed prune cannot leave the append alone
                        // (the transaction rolls both back).
                        const [row] = yield* tx
                            .select({ value: max(authzDecisions.id) })
                            .from(authzDecisions)
                        const cutoff = retentionCutoff(row?.value ?? 0)
                        if (cutoff !== null) {
                            yield* tx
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
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const rows = yield* db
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
                )
            })
        }

        userRole(userId: string): ReturnType<RoleRepositoryShape['userRole']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [row] = yield* db
                            .select({ role: user.role })
                            .from(user)
                            .where(eq(user.id, userId))
                            .limit(1)
                        return row?.role ?? null
                    })
                )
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
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        const [epochRow] = yield* db
                            .select()
                            .from(authzEpoch)
                            .where(eq(authzEpoch.id, 'global'))
                            .limit(1)
                        const [builtIn, custom, grants] = yield* Effect.all([
                            db
                                .select({
                                    name: roles.name,
                                    permissions: roles.permissions,
                                })
                                .from(roles)
                                .where(eq(roles.scope, 'platform')),
                            db.select().from(authzRoles),
                            db
                                .select()
                                .from(authzGrants)
                                .where(
                                    and(
                                        isNull(authzGrants.revokedAt),
                                        isNull(authzGrants.condition),
                                        isNull(authzGrants.scopeSelector),
                                        or(
                                            isNull(authzGrants.expiresAt),
                                            gt(
                                                authzGrants.expiresAt,
                                                new Date()
                                            )
                                        ),
                                        or(
                                            isNull(authzGrants.notBefore),
                                            lte(
                                                authzGrants.notBefore,
                                                new Date()
                                            )
                                        )
                                    )
                                ),
                        ])
                        const builtInNames = new Set(
                            builtIn.map((row) => row.name)
                        )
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
                        const assignments = grants.flatMap(
                            (row): CatalogueAssignment[] => {
                                if (
                                    row.roleId === null ||
                                    (row.subjectType !== 'user' &&
                                        row.subjectType !== 'organization') ||
                                    row.scopeType === 'node_selector' ||
                                    row.scopeSelector !== null
                                ) {
                                    return []
                                }
                                const name = nameById.get(row.roleId)
                                if (name === undefined) return []
                                return [
                                    {
                                        id: row.id,
                                        subjectType: row.subjectType,
                                        subjectId: row.subjectId,
                                        role: name,
                                        scope: {
                                            kind: row.scopeType,
                                            ...(row.scopeId === null
                                                ? {}
                                                : { id: row.scopeId }),
                                        },
                                        effect:
                                            row.effect === 'deny'
                                                ? 'deny'
                                                : 'allow',
                                    },
                                ]
                            }
                        )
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
                        }
                    })
                )
            })
        }
    }
}
