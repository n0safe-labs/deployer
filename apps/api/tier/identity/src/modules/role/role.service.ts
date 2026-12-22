import { createHash } from 'node:crypto'

import { Context, Effect } from 'effect'

import { CurrentActor, HttpRequest } from '@n0safe-labs/effect-core'

import {
    GROUP_ROLE_RANK,
    SYSTEM_ROLES_TABLE,
    checkCustomRole,
    effectivePermissions,
    isGroupRole,
    isPermission,
    isPermissionAllowedAtScope,
    isSystemOnly,
    normalizeRoleScope,
    permissionsAllowedAtScope,
    platformRoleRank,
    resolveGroupEffectiveAccess,
    roleScopeOfKind,
    scopeKindOfRoleScope,
    type Permission,
    type RoleScope,
    type ScopeKind,
    type ScopedRoleGrant,
} from '@deployer/auth/authz'
import {
    assertGrantable,
    resolveNodeSelector,
} from '@deployer/auth/permissions'
import type {
    RoleCapabilityDiff,
    RoleDecisionPage,
    RoleEffectiveExplain,
    RoleGrantExplanation,
    RoleSimulation,
    RoleTemplate,
} from '@deployer/identity-contracts'
import {
    effectivePermissionsAtScope,
    installRoleSnapshot,
    permissionsOfRole,
} from '@deployer/shared/core/authz/role-catalog/role-catalog'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { actorFromCurrent } from '@deployer/shared/core/utils/actor.utils'

import { AuditService } from '@identity/modules/audit/audit.service'
import { StepUpService } from '@identity/modules/step-up/step-up.service'

import {
    catalogPermissionsAtScope,
    conditionSummary,
    deniedPermissions,
    evaluatePermission,
    foldGroupGrants,
    grantAppliesAt,
    nodeSelectorUnresolvedViolation,
    unattributedSources,
    type AccessViolation,
    type EvaluatedGrant,
    type PermissionDecision,
    type RequestFacts,
    type TypedGrantConditionKind,
} from './effective-access'
import { ProjectAccessService } from './project-access.service'
import {
    RoleForbidden,
    RoleInvalid,
    RoleNotFound,
    type RoleFailure,
} from './role.errors'
import {
    RoleRepository,
    DECISION_LOG_LIMIT,
    type AssignmentFilter,
    type ExternalGrantInfo,
    type NewDecisionRow,
    type NodeInventoryResult,
    type RoleAssignmentRow,
    type RoleRow,
    type RoleTemplateRow,
    type SubjectGrantRow,
} from './role.repository'

/** The body a create accepts. */
export type NewRole = {
    readonly name: string
    readonly scope: RoleScope
    readonly resourceId: string | null
    readonly rank: number
    readonly label: string
    readonly description: string | null
    readonly color: string | null
    readonly permissions: readonly string[]
    /**
     * The template slug this role is cloned from, stored as provenance on the row.
     * Validated against the template catalogue at create; null when built by hand.
     * The stored `permissions` remain the resolved set — never re-expanded from it.
     */
    readonly template: string | null
}

/** The fields of a role an update may change. The name is immutable. */
export type RoleEdit = {
    readonly rank?: number
    readonly label?: string
    readonly description?: string | null
    readonly color?: string | null
    readonly permissions?: readonly string[]
    readonly scope?: RoleScope
    readonly resourceId?: string | null
}

/** A role in the product vocabulary: `global` is the stored `platform` scope. */
export type RoleView = Omit<RoleRow, 'scope' | 'source'> & {
    readonly scope: RoleScope
    /** The template slug recorded at create (provenance), or null when built by hand. */
    readonly template: string | null
}

/** A live assignment in the product vocabulary. */
export type AssignmentView = Omit<
    RoleAssignmentRow,
    | 'scope'
    | 'roleScope'
    | 'createdAt'
    | 'roleRank'
    | 'rolePermissions'
    | 'expiresAt'
    | 'notBefore'
> & {
    readonly scope: RoleScope
    readonly roleScope: RoleScope
    readonly expiresAt: string | null
    readonly notBefore: string | null
    readonly createdAt: string
}

export type EffectiveView = {
    readonly subjectId: string
    readonly scope: RoleScope
    readonly scopeId: string | null
    readonly builtIn: string[]
    readonly custom: string[]
    readonly permissions: string[]
    readonly denied: string[]
    readonly sources: string[]
}

export type AssignInput = {
    readonly subjectType: 'user' | 'organization'
    readonly subjectId: string
    readonly roleId: string
    readonly scope: RoleScope
    readonly scopeId: string | null
    readonly effect?: 'allow' | 'deny'
    readonly expiresAt?: string | null
    readonly condition?: {
        readonly kind: TypedGrantConditionKind
        readonly params: Readonly<Record<string, unknown>>
    } | null
    readonly reason?: string | null
}

export type EffectiveInput = {
    readonly subjectId: string
    readonly scope: RoleScope
    readonly scopeId: string | null
}

export type EffectiveExplainInput = EffectiveInput & {
    readonly permission: string | null
    readonly requestIp?: string | null
    readonly requestEnvironmentKind?: string | null
}

export type SimulateChange = {
    readonly kind: 'grant' | 'revoke'
    readonly roleId: string | null
    readonly permissions: readonly string[]
    readonly effect: 'allow' | 'deny'
    readonly expiresAt: string | null
    readonly condition: {
        readonly kind: TypedGrantConditionKind
        readonly params: Readonly<Record<string, unknown>>
    } | null
}

export type SimulateInput = EffectiveInput & {
    readonly change: SimulateChange
    readonly requestIp?: string | null
    readonly requestEnvironmentKind?: string | null
}

export type RoleServiceShape = {
    /** Internal check for the writers of `user.role`; not a capability, since it exposes nothing. */
    readonly isKnownPlatformRole: (
        name: string
    ) => Effect.Effect<boolean, never, DatabasePort>
    /** The platform role row a grant would hand out, so `Grants` can cap it by the permissions the role REALLY holds. */
    readonly platformRole: (
        name: string
    ) => Effect.Effect<RoleRow | null, never, DatabasePort>
    readonly list: (
        scope: RoleScope | undefined
    ) => Effect.Effect<
        RoleView[],
        RoleFailure,
        RoleRepository | CurrentActor | DatabasePort | HttpRequest
    >
    readonly create: (
        role: NewRole
    ) => Effect.Effect<
        RoleView,
        RoleFailure,
        | RoleRepository
        | CurrentActor
        | DatabasePort
        | ProjectAccessService
        | HttpRequest
        | AuditService
        | StepUpService
    >
    readonly update: (
        id: string,
        patch: RoleEdit
    ) => Effect.Effect<
        RoleView,
        RoleFailure,
        | RoleRepository
        | CurrentActor
        | DatabasePort
        | ProjectAccessService
        | HttpRequest
        | AuditService
        | StepUpService
    >
    readonly remove: (
        id: string
    ) => Effect.Effect<
        void,
        RoleFailure,
        | RoleRepository
        | CurrentActor
        | DatabasePort
        | ProjectAccessService
        | HttpRequest
        | AuditService
        | StepUpService
    >
    readonly assignments: (
        filter: AssignmentFilter
    ) => Effect.Effect<
        AssignmentView[],
        RoleFailure,
        RoleRepository | CurrentActor | DatabasePort | HttpRequest
    >
    readonly assign: (
        input: AssignInput
    ) => Effect.Effect<
        AssignmentView,
        RoleFailure,
        | RoleRepository
        | CurrentActor
        | DatabasePort
        | ProjectAccessService
        | HttpRequest
        | AuditService
        | StepUpService
    >
    readonly unassign: (
        id: string
    ) => Effect.Effect<
        void,
        RoleFailure,
        | RoleRepository
        | CurrentActor
        | DatabasePort
        | ProjectAccessService
        | HttpRequest
        | AuditService
        | StepUpService
    >
    readonly effective: (
        input: EffectiveInput
    ) => Effect.Effect<
        EffectiveView,
        RoleFailure,
        | RoleRepository
        | CurrentActor
        | DatabasePort
        | ProjectAccessService
        | HttpRequest
    >
    /** The editor's named starting points, system first (§7 of the roadmap). */
    readonly templates: (
        scope: RoleScope | undefined
    ) => Effect.Effect<
        RoleTemplate[],
        RoleFailure,
        RoleRepository | CurrentActor | DatabasePort | HttpRequest
    >
    /** What cloning a template into a custom role would add, remove or refuse. */
    readonly templateDiff: (
        slug: string,
        roleId: string | null
    ) => Effect.Effect<
        RoleCapabilityDiff,
        RoleFailure,
        | RoleRepository
        | CurrentActor
        | DatabasePort
        | ProjectAccessService
        | HttpRequest
    >
    /** Every grant that shaped one subject's access at one scope, plus a decision per permission. */
    readonly effectiveExplain: (
        input: EffectiveExplainInput
    ) => Effect.Effect<
        RoleEffectiveExplain,
        RoleFailure,
        | RoleRepository
        | CurrentActor
        | DatabasePort
        | ProjectAccessService
        | HttpRequest
    >
    /** A read-only hypothetical change; it writes no grant, audit row or epoch. */
    readonly simulate: (
        input: SimulateInput
    ) => Effect.Effect<
        RoleSimulation,
        RoleFailure,
        | RoleRepository
        | CurrentActor
        | DatabasePort
        | ProjectAccessService
        | HttpRequest
    >
    /** The newest persisted decisions (`role:read`). */
    readonly decisions: (
        limit: number
    ) => Effect.Effect<
        RoleDecisionPage,
        RoleFailure,
        RoleRepository | CurrentActor | DatabasePort | HttpRequest
    >
}

function viewOf(row: RoleRow): RoleView {
    const { source: _source, ...rest } = row
    return {
        ...rest,
        scope: roleScopeOfKind(row.scope) ?? 'global',
    }
}

function assignmentView(row: RoleAssignmentRow): AssignmentView {
    const { rolePermissions: _permissions, roleRank: _rank, ...rest } = row
    return {
        ...rest,
        scope: roleScopeOfKind(row.scope) ?? 'global',
        roleScope: roleScopeOfKind(row.roleScope) ?? 'global',
        expiresAt: row.expiresAt?.toISOString() ?? null,
        notBefore: row.notBefore?.toISOString() ?? null,
        createdAt: row.createdAt.toISOString(),
    }
}

/** The editor's view of a template row. */
function templateView(row: RoleTemplateRow): RoleTemplate {
    return {
        id: row.id,
        slug: row.slug,
        name: row.name,
        label: row.label,
        description: row.description,
        scope: roleScopeOfKind(row.scope) ?? 'global',
        baseRole: row.baseRoleSlug,
        rank: row.rank,
        permissions: [...row.permissions],
        system: row.kind === 'system',
        source: row.kind === 'system' ? 'system' : 'database',
    }
}

/** The code fallback for a template table that has not been seeded yet. */
function fallbackTemplateViews(scope: RoleScope | undefined): RoleTemplate[] {
    return Object.values(SYSTEM_ROLES_TABLE)
        .map((role): RoleTemplate => ({
            id: null,
            slug: role.name,
            name: role.name,
            label: role.label ?? role.name,
            description: role.description ?? null,
            scope: roleScopeOfKind(role.scope) ?? 'global',
            baseRole: null,
            rank: role.rank,
            permissions: [...role.permissions],
            system: true,
            source: 'system',
        }))
        .filter((template) => scope === undefined || template.scope === scope)
}

/** Decisions as the contract serialises them (mutable arrays). */
function contractDecisions(
    decisions: readonly PermissionDecision[]
): RoleEffectiveExplain['decisions'] {
    return decisions.map((decision) => ({
        ...decision,
        violations: [...decision.violations],
    }))
}

/** The explanation of one grant, with the typed condition reduced to its display form. */
function grantExplanationOf(grant: EvaluatedGrant): RoleGrantExplanation {
    return {
        id: grant.id,
        source: grant.source,
        role: grant.role,
        permissions: [...grant.permissions],
        scope: grant.scope,
        scopeId: grant.scopeId,
        effect: grant.effect,
        expiresAt: grant.expiresAt?.toISOString() ?? null,
        notBefore: grant.notBefore?.toISOString() ?? null,
        condition:
            grant.condition === null
                ? null
                : {
                      kind: grant.condition.kind,
                      summary: conditionSummary(grant.condition) ?? 'condition',
                  },
        inherited: grant.inherited,
    }
}

/** A persisted grant row as the evaluator sees it. */
function evaluatedGrantOf(
    row: SubjectGrantRow,
    placement: {
        readonly scope: RoleScope
        readonly scopeId: string | null
        readonly inherited: boolean
    }
): EvaluatedGrant {
    const roleScope = roleScopeOfKind(row.roleScope)
    return {
        id: row.id,
        roleId: row.roleId,
        source: row.roleId === null ? 'direct' : 'role',
        role: row.roleName,
        roleScope: roleScope ?? placement.scope,
        permissions: [...row.permissions],
        scope: placement.scope,
        scopeId: placement.scopeId,
        effect: row.effect,
        expiresAt: row.expiresAt,
        notBefore: row.notBefore,
        condition: row.condition,
        inherited: placement.inherited,
    }
}

/** Explicit request facts for explain/simulate; never inferred from the caller. */
function requestFactsOf(
    subjectId: string,
    now: Date,
    input: {
        readonly requestIp?: string | null
        readonly requestEnvironmentKind?: string | null
    }
): RequestFacts {
    const ip = input.requestIp?.trim() ?? ''
    const environmentKind = input.requestEnvironmentKind?.trim() ?? ''
    return {
        subjectId,
        now,
        ...(ip.length === 0 ? {} : { ip }),
        ...(environmentKind.length === 0 ? {} : { environmentKind }),
    }
}

/** Collect and dedupe typed refusals from grant resolution and permission decisions. */
function collectViolations(input: {
    readonly selectorViolations: readonly AccessViolation[]
    readonly decisions: readonly PermissionDecision[]
}): AccessViolation[] {
    const seen = new Set<string>()
    const violations: AccessViolation[] = []
    for (const violation of [
        ...input.selectorViolations,
        ...input.decisions.flatMap((decision) => decision.violations),
    ]) {
        const key = [
            violation.code,
            violation.permission ?? '',
            violation.grantId ?? '',
            violation.dependency ?? '',
            violation.detail,
        ].join('\u0000')
        if (seen.has(key)) continue
        seen.add(key)
        violations.push(violation)
    }
    return violations
}

/** The role names whose role-subject group grants are relevant to a subject state. */
function groupRoleNamesOf(
    subjectRole: string | null,
    grants: readonly EvaluatedGrant[]
): string[] {
    return [
        ...new Set(
            [subjectRole, ...grants.map((grant) => grant.role)].filter(
                (name): name is string => name !== null
            )
        ),
    ]
}

/** The hash that keeps the decision log from becoming a second account directory. */
export function redactActorId(actorId: string): string {
    return `sha256:${createHash('sha256').update(actorId).digest('hex').slice(0, 16)}`
}

/** The decision's own reason, with token-shaped values removed and the length bounded. */
export function scrubDecisionReason(reason: string): string {
    return reason.replace(/[A-Za-z0-9_-]{32,}/g, '[redacted]').slice(0, 300)
}

function decisionEntriesOf(input: {
    readonly subjectId: string
    readonly actorRole: string | null
    readonly scope: RoleScope
    readonly scopeId: string | null
    readonly decisions: readonly PermissionDecision[]
}): NewDecisionRow[] {
    const actorId = redactActorId(input.subjectId)
    return input.decisions.map((decision) => {
        const separator = decision.permission.indexOf(':')
        return {
            actorKind: 'user',
            actorId,
            actorRole: input.actorRole,
            permission: decision.permission,
            resource:
                separator < 0
                    ? decision.permission
                    : decision.permission.slice(0, separator),
            action:
                separator < 0
                    ? 'read'
                    : decision.permission.slice(separator + 1),
            scopeKind: scopeKindOfRoleScope(input.scope),
            scopeId: input.scopeId,
            decision: decision.allowed ? 'allow' : 'deny',
            mode: 'shadow',
            enforced: false,
            wouldStatus: decision.allowed ? 200 : 403,
            reason: scrubDecisionReason(decision.reason),
            undeclared: false,
            correlationId: null,
        }
    })
}

function failureOf(
    verdict: Exclude<ReturnType<typeof checkCustomRole>, { readonly ok: true }>
): RoleFailure {
    switch (verdict.reason) {
        case 'not-held':
            return new RoleForbidden({
                reason: `you cannot grant "${verdict.permission}": you do not hold it`,
            })
        case 'system-only':
            return new RoleForbidden({
                reason: `"${verdict.permission}" can only be held by a built-in role`,
            })
        case 'unknown-permission':
            return new RoleInvalid({
                reason: `"${verdict.permission}" is not a permission this platform declares`,
            })
        case 'scope-not-allowed':
            return new RoleInvalid({
                reason: `"${verdict.permission}" cannot be granted at ${verdict.scope} scope`,
            })
        case 'system-role-name':
            return new RoleInvalid({
                reason: `"${verdict.name}" is a built-in role name`,
            })
        case 'duplicate-role':
            return new RoleInvalid({
                reason: `a role named "${verdict.name}" already exists`,
            })
        case 'role-limit':
            return new RoleInvalid({
                reason: `this scope already has the maximum of ${String(verdict.limit)} custom roles`,
            })
        case 'unknown-scope':
            return new RoleInvalid({
                reason: `"${verdict.scope}" is not a role scope`,
            })
    }
}

/** The permissions the caller effectively holds at a resource scope. */
function actorPermissionsAt(
    actor: { readonly userId: string; readonly role: string },
    scope: RoleScope,
    scopeId: string | null
): Effect.Effect<
    readonly Permission[],
    never,
    DatabasePort | ProjectAccessService
> {
    return Effect.gen(function* () {
        const platform: readonly Permission[] = permissionsOfRole(actor.role)
        if (scope === 'global') {
            return effectivePermissionsAtScope(
                actor.userId,
                { kind: 'platform' },
                platform
            ).permissions
        }
        if (scope === 'project') {
            if (scopeId === null) {
                // A resource-less project role is a platform-level template; only the actor's
                // global grants can authorise its permissions.
                return effectivePermissionsAtScope(
                    actor.userId,
                    { kind: 'platform' },
                    platform
                ).permissions
            }
            const access = yield* ProjectAccessService
            const project = yield* access.projectPermissions(
                actor.userId,
                scopeId
            )
            return effectivePermissionsAtScope(
                actor.userId,
                { kind: 'project', id: scopeId },
                [...platform, ...project]
            ).permissions
        }
        if (scope === 'environment') {
            if (scopeId === null) {
                return effectivePermissionsAtScope(
                    actor.userId,
                    { kind: 'platform' },
                    platform
                ).permissions
            }
            const access = yield* ProjectAccessService
            const projectId = yield* access.environmentProjectId(scopeId)
            const project =
                projectId === null
                    ? []
                    : yield* access.projectPermissions(actor.userId, projectId)
            return effectivePermissionsAtScope(
                actor.userId,
                { kind: 'environment', id: scopeId },
                permissionsAllowedAtScope(
                    [...platform, ...project],
                    'environment'
                )
            ).permissions
        }
        return effectivePermissionsAtScope(
            actor.userId,
            { kind: 'node', ...(scopeId === null ? {} : { id: scopeId }) },
            permissionsAllowedAtScope(platform, 'node')
        ).permissions
    })
}

/**
 * Project-scoped grants require project manage access; a node grant requires node operation.
 * The global level is already gated by `role:write`/`role:assign`.
 */
function assertScopeManager(
    actor: { readonly userId: string; readonly role: string },
    scope: RoleScope,
    scopeId: string | null
): Effect.Effect<void, RoleFailure, DatabasePort | ProjectAccessService> {
    return Effect.gen(function* () {
        if (scope === 'global') return
        if (scopeId === null) {
            return yield* Effect.fail(
                new RoleForbidden({
                    reason: `a ${scope} grant needs the resource it applies to`,
                })
            )
        }
        if (scope === 'project' || scope === 'environment') {
            const access = yield* ProjectAccessService
            const projectId =
                scope === 'project'
                    ? scopeId
                    : yield* access.environmentProjectId(scopeId)
            if (projectId === null) {
                return yield* Effect.fail(new RoleNotFound({ id: scopeId }))
            }
            const me = yield* actorPermissionsAt(actor, 'project', projectId)
            if (!me.includes('project:write')) {
                return yield* Effect.fail(
                    new RoleForbidden({
                        reason: `you need project manage access on ${projectId} to grant a ${scope}-scoped role`,
                    })
                )
            }
            return
        }
        const me = yield* actorPermissionsAt(actor, 'node', scopeId)
        if (!me.includes('node:operate')) {
            return yield* Effect.fail(
                new RoleForbidden({
                    reason: `you need node:operate to grant a node-scoped role`,
                })
            )
        }
    })
}

/** The caller's rank: the code table first, then a custom role's stored rank. */
function actorRank(
    repository: RoleRepository['Service'],
    actorRole: string
): Effect.Effect<number, never, DatabasePort> {
    return Effect.gen(function* () {
        const declared = platformRoleRank(actorRole)
        if (declared >= 0) return declared
        const row = yield* repository.findPlatformByName(actorRole)
        return row?.rank ?? -1
    })
}

function assertRank(
    callerRank: number,
    rank: number
): Effect.Effect<void, RoleFailure> {
    if (rank >= callerRank) {
        return Effect.fail(
            new RoleForbidden({
                reason: 'a role must rank below your own',
            })
        )
    }
    return Effect.void
}

/** Canonical project ladder plus the legacy `viewer` alias. Unknown roles fail closed. */
const PROJECT_ROLE_RANKS: Readonly<Record<string, number>> = {
    owner: 3,
    maintainer: 2,
    deployer: 1,
    member: 0,
    viewer: 0,
}

function projectRoleRankOf(role: string | null): number | null {
    if (role === null) return null
    return PROJECT_ROLE_RANKS[role] ?? null
}

function groupRoleRankOf(role: string): number | null {
    return isGroupRole(role) ? GROUP_ROLE_RANK[role] : null
}

/**
 * Revoke authority is rank-capped in the grant's own scope.
 *
 * Platform/global grants use the platform rank table (strictly above the target role).
 * Project/environment/service grants use the project ladder, with platform `superAdmin`
 * as the only cross-scope override (consistent with it holding every bundle). Group
 * grants resolve the full chain and use the group ladder plus implicit owner (group
 * owner node or project owner); a malformed/cyclic chain or an unattached root fails
 * closed. Platform `admin` is NOT a project/group bypass — it needs the same rank.
 */
function assertPlatformRevokeRank(
    repository: RoleRepository['Service'],
    actor: { readonly userId: string; readonly role: string },
    targetRank: number
): Effect.Effect<void, RoleFailure, DatabasePort> {
    return Effect.gen(function* () {
        const callerRank = yield* actorRank(repository, actor.role)
        if (
            !Number.isFinite(targetRank) ||
            targetRank < 0 ||
            callerRank < 0 ||
            targetRank >= callerRank
        ) {
            return yield* Effect.fail(
                new RoleForbidden({
                    reason: 'you may only revoke a grant for a role that ranks strictly below your own',
                })
            )
        }
    })
}

function assertProjectRevokeRank(
    repository: RoleRepository['Service'],
    actor: { readonly userId: string; readonly role: string },
    projectId: string,
    targetRank: number
): Effect.Effect<void, RoleFailure, DatabasePort> {
    return Effect.gen(function* () {
        if (actor.role === 'superAdmin') return
        const context = yield* repository.projectRankContext(
            projectId,
            actor.userId
        )
        if (context === null) {
            return yield* Effect.fail(
                new RoleForbidden({
                    reason: 'you cannot revoke a grant on a project you do not belong to',
                })
            )
        }
        const actorRole =
            context.ownerId === actor.userId ? 'owner' : context.actorRole
        const callerRank = projectRoleRankOf(actorRole)
        if (
            callerRank === null ||
            !Number.isFinite(targetRank) ||
            targetRank < 0
        ) {
            return yield* Effect.fail(
                new RoleForbidden({
                    reason: 'you cannot revoke this project grant',
                })
            )
        }
        if (targetRank >= callerRank) {
            return yield* Effect.fail(
                new RoleForbidden({
                    reason: 'you may only revoke a project grant for a role that ranks strictly below your own',
                })
            )
        }
    })
}

function assertGroupRevokeRank(
    repository: RoleRepository['Service'],
    actor: { readonly userId: string; readonly role: string },
    groupId: string,
    targetRank: number
): Effect.Effect<void, RoleFailure, DatabasePort> {
    return Effect.gen(function* () {
        const chain = yield* repository.groupRankChain(groupId)
        if (!chain.ok) {
            return yield* Effect.fail(
                new RoleForbidden({
                    reason: 'the group hierarchy for this grant could not be verified',
                })
            )
        }
        const root = chain.nodes[chain.nodes.length - 1]
        if (root === undefined) {
            return yield* Effect.fail(
                new RoleForbidden({
                    reason: 'the group root is not attached to a project',
                })
            )
        }
        if (root.projectId === null) {
            return yield* Effect.fail(
                new RoleForbidden({
                    reason: 'the group root is not attached to a project',
                })
            )
        }
        if (actor.role === 'superAdmin') return
        if (!Number.isFinite(targetRank) || targetRank < 0) {
            return yield* Effect.fail(
                new RoleForbidden({
                    reason: 'you cannot revoke this group grant',
                })
            )
        }
        const context = yield* repository.projectRankContext(
            root.projectId,
            actor.userId
        )
        if (context === null) {
            return yield* Effect.fail(
                new RoleForbidden({
                    reason: 'you cannot revoke a grant on a group you do not belong to',
                })
            )
        }
        const projectOwner =
            (context.ownerId === actor.userId ? 'owner' : context.actorRole) ===
            'owner'
        const rawGrants = yield* repository.actorGroupGrants(
            chain.nodes.map((node) => node.id),
            actor.userId,
            [actor.role]
        )
        const grants = rawGrants.flatMap((grant) =>
            isGroupRole(grant.role)
                ? [
                      {
                          id: grant.id,
                          groupId: grant.groupId,
                          subjectType: grant.subjectType,
                          subjectId: grant.subjectId,
                          role: grant.role,
                      },
                  ]
                : []
        )
        const access = resolveGroupEffectiveAccess({
            groupId,
            chain: chain.nodes.map((node) => ({
                id: node.id,
                ownerId: node.ownerId,
            })),
            grants,
            subject: { userId: actor.userId, roleNames: [actor.role] },
        })
        const groupRank =
            access.role === null ? -1 : GROUP_ROLE_RANK[access.role]
        const effectiveRank = projectOwner
            ? Math.max(groupRank, GROUP_ROLE_RANK.owner)
            : groupRank
        if (effectiveRank < 0) {
            return yield* Effect.fail(
                new RoleForbidden({
                    reason: 'you cannot revoke a grant on a group you do not manage',
                })
            )
        }
        if (targetRank >= effectiveRank) {
            return yield* Effect.fail(
                new RoleForbidden({
                    reason: 'you may only revoke a group grant for a role that ranks strictly below your own',
                })
            )
        }
    })
}

function assertCanRevokeAssignment(
    repository: RoleRepository['Service'],
    actor: { readonly userId: string; readonly role: string },
    assignment: RoleAssignmentRow
): Effect.Effect<void, RoleFailure, DatabasePort | ProjectAccessService> {
    return Effect.gen(function* () {
        const targetRank = assignment.roleRank
        switch (assignment.scope) {
            case 'platform':
            case 'node':
                return yield* assertPlatformRevokeRank(
                    repository,
                    actor,
                    targetRank
                )
            case 'project': {
                if (assignment.scopeId === null) {
                    return yield* Effect.fail(
                        new RoleForbidden({
                            reason: 'a project grant has no project id',
                        })
                    )
                }
                return yield* assertProjectRevokeRank(
                    repository,
                    actor,
                    assignment.scopeId,
                    targetRank
                )
            }
            case 'environment': {
                if (assignment.scopeId === null) {
                    return yield* Effect.fail(
                        new RoleForbidden({
                            reason: 'an environment grant has no environment id',
                        })
                    )
                }
                if (actor.role === 'superAdmin') return
                const access = yield* ProjectAccessService
                const projectId = yield* access.environmentProjectId(
                    assignment.scopeId
                )
                if (projectId === null) {
                    return yield* Effect.fail(
                        new RoleForbidden({
                            reason: 'the environment project could not be resolved',
                        })
                    )
                }
                return yield* assertProjectRevokeRank(
                    repository,
                    actor,
                    projectId,
                    targetRank
                )
            }
            case 'service': {
                if (assignment.scopeId === null) {
                    return yield* Effect.fail(
                        new RoleForbidden({
                            reason: 'a service grant has no service id',
                        })
                    )
                }
                if (actor.role === 'superAdmin') return
                const projectId = yield* repository.serviceProjectId(
                    assignment.scopeId
                )
                if (projectId === null) {
                    return yield* Effect.fail(
                        new RoleForbidden({
                            reason: 'the service project could not be resolved',
                        })
                    )
                }
                return yield* assertProjectRevokeRank(
                    repository,
                    actor,
                    projectId,
                    targetRank
                )
            }
            case 'group': {
                if (assignment.scopeId === null) {
                    return yield* Effect.fail(
                        new RoleForbidden({
                            reason: 'a group grant has no group id',
                        })
                    )
                }
                return yield* assertGroupRevokeRank(
                    repository,
                    actor,
                    assignment.scopeId,
                    targetRank
                )
            }
            default:
                return yield* Effect.fail(
                    new RoleForbidden({
                        reason: 'this grant scope cannot be verified for revoke',
                    })
                )
        }
    })
}

function assertCanRevokeExternalGrant(
    repository: RoleRepository['Service'],
    actor: { readonly userId: string; readonly role: string },
    external: ExternalGrantInfo
): Effect.Effect<void, RoleFailure, DatabasePort> {
    return Effect.gen(function* () {
        if (external.grantKind === 'project_collaborator') {
            const targetRank = projectRoleRankOf(external.role)
            if (targetRank === null) {
                return yield* Effect.fail(
                    new RoleForbidden({
                        reason: 'the collaborator role cannot be ranked for revoke',
                    })
                )
            }
            return yield* assertProjectRevokeRank(
                repository,
                actor,
                external.projectId,
                targetRank
            )
        }
        const targetRank = groupRoleRankOf(external.role)
        if (targetRank === null) {
            return yield* Effect.fail(
                new RoleForbidden({
                    reason: 'the group role cannot be ranked for revoke',
                })
            )
        }
        return yield* assertGroupRevokeRank(
            repository,
            actor,
            external.groupId,
            targetRank
        )
    })
}

/** A role's permissions must be a subset of the actor's at the role's scope. */
function assertRolePermissions(input: {
    readonly name: string
    readonly scope: RoleScope
    readonly permissions: readonly string[]
    readonly actorPermissions: readonly Permission[]
    readonly existing: readonly { name: string; scopeKind: ScopeKind }[]
}): Effect.Effect<void, RoleFailure> {
    const verdict = checkCustomRole({
        draft: {
            name: input.name,
            scope: input.scope,
            permissions: input.permissions as Permission[],
        },
        actorPermissions: [...input.actorPermissions],
        existing: input.existing,
    })
    return verdict.ok ? Effect.void : Effect.fail(failureOf(verdict))
}

/**
 * Reading roles is `role:read`, managing them is `role:write`, assigning them is `role:assign`.
 *
 * ── WHY A ROLE EDIT IS CAPPED TWICE ─────────────────────────────────────────
 * A role is configuration, but it is PRIVILEGE configuration. Two independent caps stop "manage
 * roles" from becoming "grant myself everything": the rank must stay strictly below the editor's,
 * and every permission must already be the editor's own at the role's scope. Neither is inferred
 * from the other — a low-rank role can still hold a powerful permission.
 *
 * ── WHY A SCOPED ROLE IS INTERSECTED ────────────────────────────────────────
 * A project role cannot hold `user:delete` even when its creator does. The scope intersection is
 * applied when the role is written and again when capabilities are resolved, so a row that
 * predates a scope rule still cannot widen.
 */
export class RoleService extends Context.Service<
    RoleService,
    RoleServiceShape
>()('identity/RoleService') {
    static readonly live = class RoleServiceImpl implements RoleServiceShape {
        private readonly repository: RoleRepository['Service']

        constructor(repository: RoleRepository['Service']) {
            this.repository = repository
        }

        isKnownPlatformRole(
            name: string
        ): ReturnType<RoleServiceShape['isKnownPlatformRole']> {
            return this.repository.isKnownPlatformRole(name)
        }

        platformRole(
            name: string
        ): ReturnType<RoleServiceShape['platformRole']> {
            return this.repository.findPlatformByName(name)
        }

        list(
            scope: RoleScope | undefined
        ): ReturnType<RoleServiceShape['list']> {
            const repository = this.repository
            return Effect.gen(function* () {
                const actor = actorFromCurrent(yield* CurrentActor)
                if (!permissionsOfRole(actor.role).includes('role:read')) {
                    return yield* Effect.fail(
                        new RoleForbidden({ reason: 'actor lacks role:read' })
                    )
                }
                const kind =
                    scope === undefined
                        ? undefined
                        : scopeKindOfRoleScope(scope)
                const rows = yield* repository.list(kind)
                return rows.map(viewOf)
            })
        }

        create(role: NewRole): ReturnType<RoleServiceShape['create']> {
            const repository = this.repository
            return Effect.gen({ self: this }, function* () {
                const actor = actorFromCurrent(yield* CurrentActor)
                yield* this.assertWriter(actor.role)
                yield* this.assertStepUp()

                const scope = normalizeRoleScope(role.scope)
                if (scope === null) {
                    return yield* Effect.fail(
                        new RoleInvalid({
                            reason: `"${role.scope}" is not a role scope`,
                        })
                    )
                }
                if (scope === 'global' && role.resourceId !== null) {
                    return yield* Effect.fail(
                        new RoleInvalid({
                            reason: 'a global role is not bound to one resource',
                        })
                    )
                }
                // Provenance is validated like the diff path resolves it: the stored
                // template row first, then the code fallback. An unknown slug is a
                // caller error, never a silent null — recording provenance that does
                // not exist would make the editor claim a lineage it cannot show.
                // The submitted permissions are NOT forced to equal the template's:
                // the editor may add or remove, and the stored array is the truth.
                let templateSlug: string | null = null
                if (role.template !== null) {
                    const known =
                        (yield* repository.findTemplateBySlug(role.template)) ??
                        fallbackTemplateViews(undefined).find(
                            (candidate) => candidate.slug === role.template
                        )
                    if (known === undefined) {
                        return yield* Effect.fail(
                            new RoleInvalid({
                                reason: `no role template named "${role.template}"`,
                            })
                        )
                    }
                    templateSlug = role.template
                }
                yield* assertRank(
                    yield* actorRank(repository, actor.role),
                    role.rank
                )
                if (scope !== 'global') {
                    yield* assertScopeManager(actor, scope, role.resourceId)
                }

                const duplicate = yield* repository.findByName(role.name)
                if (duplicate !== null) {
                    return yield* Effect.fail(
                        new RoleInvalid({
                            reason: `a role named "${role.name}" already exists`,
                        })
                    )
                }

                const existing = yield* repository.list(
                    scopeKindOfRoleScope(scope)
                )
                const mine = yield* actorPermissionsAt(
                    actor,
                    scope,
                    role.resourceId
                )
                yield* assertRolePermissions({
                    name: role.name,
                    scope,
                    permissions: role.permissions,
                    actorPermissions: mine,
                    existing: existing
                        .filter((row) => !row.isSystem)
                        .map((row) => ({
                            name: row.name,
                            scopeKind: row.scope,
                        })),
                })
                if (mine.length === 0) {
                    return yield* Effect.fail(
                        new RoleForbidden({
                            reason: 'you hold no permission at this scope',
                        })
                    )
                }

                const created = yield* repository.create({
                    name: role.name,
                    scope: scopeKindOfRoleScope(scope),
                    resourceId: role.resourceId,
                    rank: role.rank,
                    label: role.label,
                    description: role.description,
                    color: role.color,
                    isSystem: false,
                    permissions: [...role.permissions],
                    template: templateSlug,
                })

                const audit = yield* AuditService
                yield* audit.record({
                    action: 'role-created',
                    actorId: actor.userId,
                    detail: {
                        role: created.name,
                        scope,
                        resourceId: role.resourceId,
                        rank: created.rank,
                        permissions: created.permissions,
                        template: templateSlug,
                    },
                })
                yield* this.reloadCatalogue()
                return viewOf(created)
            })
        }

        update(
            id: string,
            patch: RoleEdit
        ): ReturnType<RoleServiceShape['update']> {
            const repository = this.repository
            return Effect.gen({ self: this }, function* () {
                const actor = actorFromCurrent(yield* CurrentActor)
                yield* this.assertWriter(actor.role)
                yield* this.assertStepUp()

                const current = yield* repository.findById(id)
                if (current === null)
                    return yield* Effect.fail(new RoleNotFound({ id }))
                if (current.isSystem) {
                    return yield* Effect.fail(
                        new RoleForbidden({
                            reason: 'a built-in role is changed by re-seeding, not by an edit',
                        })
                    )
                }

                const scope = normalizeRoleScope(patch.scope ?? current.scope)
                if (scope === null) {
                    return yield* Effect.fail(
                        new RoleInvalid({
                            reason: `"${current.scope}" is not a role scope`,
                        })
                    )
                }
                const resourceId =
                    patch.resourceId === undefined
                        ? current.resourceId
                        : patch.resourceId
                const changingTarget =
                    scopeKindOfRoleScope(scope) !== current.scope ||
                    resourceId !== current.resourceId
                if (changingTarget && current.source === 'legacy') {
                    return yield* Effect.fail(
                        new RoleInvalid({
                            reason: 'a legacy custom role cannot become resource-scoped; create a new role instead',
                        })
                    )
                }
                if (changingTarget) {
                    const [live, holders] = yield* Effect.all([
                        repository.countLiveAssignments(id),
                        repository.countUsersWithRole(current.name),
                    ])
                    if (live + holders > 0) {
                        return yield* Effect.fail(
                            new RoleInvalid({
                                reason: `the role is assigned ${String(live + holders)} time(s); reassign them before changing its scope`,
                            })
                        )
                    }
                }
                if (scope === 'global' && resourceId !== null) {
                    return yield* Effect.fail(
                        new RoleInvalid({
                            reason: 'a global role is not bound to one resource',
                        })
                    )
                }
                if (scope !== 'global') {
                    yield* assertScopeManager(actor, scope, resourceId)
                }
                const rank = patch.rank ?? current.rank
                yield* assertRank(
                    yield* actorRank(repository, actor.role),
                    rank
                )

                const existing = yield* repository.list(
                    scopeKindOfRoleScope(scope)
                )
                const mine = yield* actorPermissionsAt(actor, scope, resourceId)
                yield* assertRolePermissions({
                    name: current.name,
                    scope,
                    permissions: patch.permissions ?? current.permissions,
                    actorPermissions: mine,
                    existing: existing
                        .filter((row) => row.id !== id && !row.isSystem)
                        .map((row) => ({
                            name: row.name,
                            scopeKind: row.scope,
                        })),
                })

                const updated = yield* repository.update(id, {
                    ...(patch.rank === undefined ? {} : { rank: patch.rank }),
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
                        : { permissions: patch.permissions }),
                    ...(changingTarget
                        ? {
                              scope: scopeKindOfRoleScope(scope),
                              resourceId,
                          }
                        : {}),
                })
                if (updated === null) {
                    return yield* Effect.fail(new RoleNotFound({ id }))
                }

                const audit = yield* AuditService
                yield* audit.record({
                    action: 'role-updated',
                    actorId: actor.userId,
                    detail: {
                        role: updated.name,
                        from: current.permissions,
                        to: updated.permissions,
                        scope,
                    },
                })
                yield* this.reloadCatalogue()
                return viewOf(updated)
            })
        }

        remove(id: string): ReturnType<RoleServiceShape['remove']> {
            const repository = this.repository
            return Effect.gen({ self: this }, function* () {
                const actor = actorFromCurrent(yield* CurrentActor)
                yield* this.assertWriter(actor.role)
                yield* this.assertStepUp()

                const current = yield* repository.findById(id)
                if (current === null)
                    return yield* Effect.fail(new RoleNotFound({ id }))
                if (current.isSystem) {
                    return yield* Effect.fail(
                        new RoleForbidden({
                            reason: 'a built-in role cannot be deleted',
                        })
                    )
                }

                const [assignments, holders] = yield* Effect.all([
                    repository.countLiveAssignments(id),
                    repository.countUsersWithRole(current.name),
                ])
                if (assignments + holders > 0) {
                    return yield* Effect.fail(
                        new RoleInvalid({
                            reason: `"${current.name}" is still assigned to ${String(assignments + holders)} subject(s); reassign them first`,
                        })
                    )
                }

                // The delete refuses while an account or a live grant still names it, and bumps
                // the epoch, in the repository's own transaction.
                const outcome = yield* repository.delete(id)
                if (outcome === 'held') {
                    return yield* Effect.fail(
                        new RoleInvalid({
                            reason: `accounts or assignments still hold "${current.name}"`,
                        })
                    )
                }
                if (outcome === 'missing') {
                    return yield* Effect.fail(new RoleNotFound({ id }))
                }

                const audit = yield* AuditService
                yield* audit.record({
                    action: 'role-deleted',
                    actorId: actor.userId,
                    detail: { role: current.name },
                })
                yield* this.reloadCatalogue()
            })
        }

        assignments(
            filter: AssignmentFilter
        ): ReturnType<RoleServiceShape['assignments']> {
            const repository = this.repository
            return Effect.gen(function* () {
                const actor = actorFromCurrent(yield* CurrentActor)
                if (!permissionsOfRole(actor.role).includes('role:read')) {
                    return yield* Effect.fail(
                        new RoleForbidden({ reason: 'actor lacks role:read' })
                    )
                }
                const rows = yield* repository.listAssignments(filter)
                return rows.map(assignmentView)
            })
        }

        assign(input: AssignInput): ReturnType<RoleServiceShape['assign']> {
            const repository = this.repository
            return Effect.gen({ self: this }, function* () {
                const actor = actorFromCurrent(yield* CurrentActor)
                yield* this.assertAssigner(actor.role)
                yield* this.assertStepUp()

                const role = yield* repository.findById(input.roleId)
                if (role === null)
                    return yield* Effect.fail(
                        new RoleNotFound({ id: input.roleId })
                    )
                if (role.isSystem) {
                    return yield* Effect.fail(
                        new RoleInvalid({
                            reason: 'a built-in role is assigned through the account or project membership',
                        })
                    )
                }
                if (role.source === 'legacy') {
                    return yield* Effect.fail(
                        new RoleInvalid({
                            reason: 'a legacy custom role has no scope; recreate it as a scoped role first',
                        })
                    )
                }
                const scope = normalizeRoleScope(input.scope)
                if (scope === null)
                    return yield* Effect.fail(
                        new RoleInvalid({
                            reason: `"${input.scope}" is not a role scope`,
                        })
                    )
                const roleScope = roleScopeOfKind(role.scope) ?? 'global'
                if (roleScope !== scope) {
                    return yield* Effect.fail(
                        new RoleInvalid({
                            reason: `"${role.name}" is a ${roleScope} role and cannot be assigned at ${scope} scope`,
                        })
                    )
                }
                if (
                    role.resourceId !== null &&
                    role.resourceId !== input.scopeId
                ) {
                    return yield* Effect.fail(
                        new RoleInvalid({
                            reason: `"${role.name}" is bound to ${role.resourceId}`,
                        })
                    )
                }
                if (scope !== 'global' && input.scopeId === null) {
                    return yield* Effect.fail(
                        new RoleInvalid({
                            reason: `a ${scope} assignment needs the resource it applies to`,
                        })
                    )
                }
                if (scope === 'global' && input.scopeId !== null) {
                    return yield* Effect.fail(
                        new RoleInvalid({
                            reason: 'a global assignment has no resource id',
                        })
                    )
                }

                const effect = input.effect ?? 'allow'
                const reason = input.reason?.trim() ?? ''
                if (effect === 'deny' && reason.length === 0) {
                    return yield* Effect.fail(
                        new RoleInvalid({
                            reason: 'a deny must say why (reason)',
                        })
                    )
                }
                const now = new Date()
                let expiresAt: Date | null = null
                if (input.expiresAt !== null && input.expiresAt !== undefined) {
                    const parsed = new Date(input.expiresAt)
                    if (Number.isNaN(parsed.getTime())) {
                        return yield* Effect.fail(
                            new RoleInvalid({
                                reason: 'expiresAt is not a valid timestamp',
                            })
                        )
                    }
                    if (parsed.getTime() <= now.getTime()) {
                        return yield* Effect.fail(
                            new RoleInvalid({
                                reason: 'expiresAt must be in the future',
                            })
                        )
                    }
                    const yearFromNow =
                        now.getTime() + 365 * 24 * 60 * 60 * 1000
                    if (effect === 'deny' && parsed.getTime() > yearFromNow) {
                        return yield* Effect.fail(
                            new RoleInvalid({
                                reason: 'a deny may not outlive 365 days',
                            })
                        )
                    }
                    expiresAt = parsed
                }

                if (input.subjectType === 'user') {
                    const existingRole = yield* repository.userRole(
                        input.subjectId
                    )
                    if (existingRole === null) {
                        return yield* Effect.fail(
                            new RoleNotFound({ id: input.subjectId })
                        )
                    }
                }

                yield* assertScopeManager(actor, scope, input.scopeId)
                // A deny is not an escalation: it removes access, so the subset/rank check
                // that guards an allow does not apply. The scope/step-up checks above still do.
                if (effect === 'allow') {
                    const mine = yield* actorPermissionsAt(
                        actor,
                        scope,
                        input.scopeId
                    )
                    const callerRank = yield* actorRank(repository, actor.role)
                    const refusal = assertGrantable({
                        grantor: {
                            permissions: mine,
                            rank: callerRank,
                            role: actor.role,
                        },
                        request: {
                            effect: 'allow',
                            target: { kind: 'role', role: role.name },
                            permissions: role.permissions,
                            scope: {
                                kind: scopeKindOfRoleScope(scope),
                                ...(input.scopeId === null
                                    ? {}
                                    : { id: input.scopeId }),
                            },
                            rank: role.rank,
                            source: 'assign',
                        },
                    })
                    if (refusal !== null) {
                        return yield* Effect.fail(
                            new RoleForbidden({ reason: refusal.message })
                        )
                    }
                }

                const assigned = yield* repository.assign({
                    subjectType: input.subjectType,
                    subjectId: input.subjectId,
                    roleId: role.id,
                    scope: scopeKindOfRoleScope(scope),
                    scopeId: input.scopeId,
                    grantedBy: actor.userId,
                    effect,
                    expiresAt,
                    condition: input.condition ?? null,
                    reason: reason.length === 0 ? null : reason,
                })
                if (assigned === null) {
                    return yield* Effect.fail(
                        new RoleNotFound({ id: input.roleId })
                    )
                }

                const audit = yield* AuditService
                yield* audit.record({
                    action: 'role-assigned',
                    actorId: actor.userId,
                    targetId: input.subjectId,
                    detail: {
                        role: role.name,
                        subjectType: input.subjectType,
                        scope,
                        scopeId: input.scopeId,
                        effect,
                        expiresAt: expiresAt?.toISOString() ?? null,
                        condition: input.condition?.kind ?? null,
                        reason: reason.length === 0 ? null : reason,
                    },
                })
                yield* this.reloadCatalogue()
                return assignmentView(assigned)
            })
        }

        unassign(id: string): ReturnType<RoleServiceShape['unassign']> {
            const repository = this.repository
            return Effect.gen({ self: this }, function* () {
                const actor = actorFromCurrent(yield* CurrentActor)
                yield* this.assertAssigner(actor.role)
                yield* this.assertStepUp()

                const assignment = yield* repository.findAssignmentById(id)
                if (assignment === null) {
                    const pending = yield* repository.findExternalGrant(id)
                    if (pending === null) {
                        return yield* Effect.fail(new RoleNotFound({ id }))
                    }
                    yield* assertCanRevokeExternalGrant(
                        repository,
                        actor,
                        pending
                    )
                    const external = yield* repository.revokeExternalGrant(id)
                    if (external === null) {
                        return yield* Effect.fail(new RoleNotFound({ id }))
                    }
                    const audit = yield* AuditService
                    yield* audit.record({
                        action: 'role-unassigned',
                        actorId: actor.userId,
                        targetId: external.subjectId,
                        detail: {
                            grantKind: external.grantKind,
                            role: external.role,
                            scopeId: external.scopeId,
                            projectId: external.projectId,
                        },
                    })
                    return
                }
                yield* assertCanRevokeAssignment(repository, actor, assignment)
                const outcome = yield* repository.unassign(id)
                if (outcome === 'missing') {
                    return yield* Effect.fail(new RoleNotFound({ id }))
                }
                const audit = yield* AuditService
                yield* audit.record({
                    action: 'role-unassigned',
                    actorId: actor.userId,
                    targetId: assignment.subjectId,
                    detail: {
                        role: assignment.roleName,
                        scope: roleScopeOfKind(assignment.scope),
                        scopeId: assignment.scopeId,
                    },
                })
                yield* this.reloadCatalogue()
            })
        }

        effective(
            input: EffectiveInput
        ): ReturnType<RoleServiceShape['effective']> {
            const repository = this.repository
            return Effect.gen({ self: this }, function* () {
                const actor = actorFromCurrent(yield* CurrentActor)
                if (!permissionsOfRole(actor.role).includes('role:read')) {
                    return yield* Effect.fail(
                        new RoleForbidden({ reason: 'actor lacks role:read' })
                    )
                }
                const scope = normalizeRoleScope(input.scope)
                if (scope === null)
                    return yield* Effect.fail(
                        new RoleInvalid({
                            reason: `"${input.scope}" is not a role scope`,
                        })
                    )

                const builtIn = yield* this.builtInPermissions(
                    input.subjectId,
                    scope,
                    input.scopeId
                )
                const assignments = yield* repository.listAssignments({
                    subjectId: input.subjectId,
                })
                const grants: ScopedRoleGrant[] = assignments.map((row) => ({
                    id: row.id,
                    role: row.roleName,
                    roleScope: roleScopeOfKind(row.roleScope) ?? 'global',
                    scope: {
                        kind: row.scope,
                        ...(row.scopeId === null ? {} : { id: row.scopeId }),
                    },
                    effect: row.effect,
                    permissions: row.rolePermissions,
                }))
                // A project grant is inherited by the environments under it. The gate walks
                // the lineage; the preview is one scope, so it folds the parent grant into
                // the requested environment (the merge still intersects it with that scope).
                if (scope === 'environment' && input.scopeId !== null) {
                    const access = yield* ProjectAccessService
                    const projectId = yield* access.environmentProjectId(
                        input.scopeId
                    )
                    if (projectId !== null) {
                        const parent = yield* repository.listAssignments({
                            subjectId: input.subjectId,
                            scope: 'project',
                            scopeId: projectId,
                        })
                        grants.push(
                            ...parent.map((row) => ({
                                id: `${row.id}:inherited`,
                                role: row.roleName,
                                roleScope:
                                    roleScopeOfKind(row.roleScope) ?? 'project',
                                scope: {
                                    kind: 'environment' as const,
                                    id: input.scopeId ?? undefined,
                                },
                                effect: row.effect,
                                permissions: row.rolePermissions,
                            }))
                        )
                    }
                }
                const merged = effectivePermissions({
                    requested: {
                        kind: scopeKindOfRoleScope(scope),
                        ...(input.scopeId === null
                            ? {}
                            : { id: input.scopeId }),
                    },
                    builtIn,
                    grants,
                })
                return {
                    subjectId: input.subjectId,
                    scope,
                    scopeId: input.scopeId,
                    builtIn: [...merged.builtIn],
                    custom: [...merged.custom],
                    permissions: [...merged.permissions],
                    denied: [...merged.denied],
                    sources: [...merged.sources],
                }
            })
        }

        templates(
            scope: RoleScope | undefined
        ): ReturnType<RoleServiceShape['templates']> {
            const repository = this.repository
            return Effect.gen(function* () {
                const actor = actorFromCurrent(yield* CurrentActor)
                if (!permissionsOfRole(actor.role).includes('role:read')) {
                    return yield* Effect.fail(
                        new RoleForbidden({ reason: 'actor lacks role:read' })
                    )
                }
                const kind =
                    scope === undefined
                        ? undefined
                        : scopeKindOfRoleScope(scope)
                const rows = yield* repository.listTemplates(kind)
                const views =
                    rows.length === 0
                        ? fallbackTemplateViews(scope)
                        : rows.map(templateView)
                return views.sort(
                    (left, right) =>
                        Number(right.system) - Number(left.system) ||
                        right.rank - left.rank ||
                        left.name.localeCompare(right.name)
                )
            })
        }

        templateDiff(
            slug: string,
            roleId: string | null
        ): ReturnType<RoleServiceShape['templateDiff']> {
            const repository = this.repository
            return Effect.gen({ self: this }, function* () {
                const actor = actorFromCurrent(yield* CurrentActor)
                if (!permissionsOfRole(actor.role).includes('role:read')) {
                    return yield* Effect.fail(
                        new RoleForbidden({ reason: 'actor lacks role:read' })
                    )
                }

                const template =
                    (yield* repository.findTemplateBySlug(slug)) ??
                    fallbackTemplateViews(undefined).find(
                        (candidate) => candidate.slug === slug
                    )
                if (template === undefined) {
                    return yield* Effect.fail(new RoleNotFound({ id: slug }))
                }

                const role =
                    roleId === null ? null : yield* repository.findById(roleId)
                if (roleId !== null && role === null) {
                    return yield* Effect.fail(new RoleNotFound({ id: roleId }))
                }
                if (
                    role !== null &&
                    (role.isSystem || role.source !== 'custom')
                ) {
                    return yield* Effect.fail(
                        new RoleInvalid({
                            reason: 'only a custom role can be compared with a template',
                        })
                    )
                }

                const scope =
                    role === null
                        ? (normalizeRoleScope(template.scope) ?? null)
                        : (normalizeRoleScope(role.scope) ??
                          normalizeRoleScope(template.scope) ??
                          null)
                if (scope === null) {
                    return yield* Effect.fail(
                        new RoleInvalid({
                            reason: `"${template.scope}" is not a role scope`,
                        })
                    )
                }
                const mine = yield* actorPermissionsAt(
                    actor,
                    scope,
                    role?.resourceId ?? null
                )
                const existing = yield* repository.list(
                    scopeKindOfRoleScope(scope)
                )
                const current = role === null ? [] : [...role.permissions]
                const accepted: Permission[] = []
                const refused: { permission: string; reason: string }[] = []

                for (const permission of template.permissions) {
                    if (!isPermission(permission)) {
                        refused.push({
                            permission,
                            reason: `"${permission}" is not a permission this platform declares`,
                        })
                        continue
                    }
                    if (isSystemOnly(permission)) {
                        refused.push({
                            permission,
                            reason: `"${permission}" can only be held by a built-in role`,
                        })
                        continue
                    }
                    if (!isPermissionAllowedAtScope(permission, scope)) {
                        refused.push({
                            permission,
                            reason: `"${permission}" cannot be granted at ${scope} scope`,
                        })
                        continue
                    }
                    if (!mine.includes(permission)) {
                        refused.push({
                            permission,
                            reason: `you do not hold "${permission}" at ${scope} scope`,
                        })
                        continue
                    }
                    accepted.push(permission)
                }

                // The same name/limit rules the writer applies. They only make sense when a
                // role is named; a bare template diff is a preview of the permission set.
                if (role !== null) {
                    const verdict = checkCustomRole({
                        draft: {
                            name: role.name,
                            scope,
                            permissions: accepted,
                        },
                        actorPermissions: mine,
                        existing: existing
                            .filter(
                                (row) => !row.isSystem && row.id !== role.id
                            )
                            .map((row) => ({
                                name: row.name,
                                scopeKind: row.scope,
                            })),
                    })
                    if (
                        !verdict.ok &&
                        (verdict.reason === 'duplicate-role' ||
                            verdict.reason === 'role-limit' ||
                            verdict.reason === 'system-role-name')
                    ) {
                        const reason = failureOf(verdict).publicMessage()
                        for (const permission of accepted.splice(0)) {
                            refused.push({ permission, reason })
                        }
                    }
                }

                const proposed = accepted.filter(
                    (permission) =>
                        !refused.some(
                            (entry) => entry.permission === permission
                        )
                )
                const proposedSet = new Set<string>(proposed)
                const currentSet = new Set<string>(current)
                return {
                    templateSlug: template.slug,
                    roleId: role?.id ?? null,
                    current,
                    proposed,
                    added: proposed.filter(
                        (permission) => !currentSet.has(permission)
                    ),
                    removed: current.filter(
                        (permission) => !proposedSet.has(permission)
                    ),
                    retained: proposed.filter((permission) =>
                        currentSet.has(permission)
                    ),
                    refused,
                }
            })
        }

        effectiveExplain(
            input: EffectiveExplainInput
        ): ReturnType<RoleServiceShape['effectiveExplain']> {
            const repository = this.repository
            return Effect.gen({ self: this }, function* () {
                const actor = actorFromCurrent(yield* CurrentActor)
                if (!permissionsOfRole(actor.role).includes('role:read')) {
                    return yield* Effect.fail(
                        new RoleForbidden({ reason: 'actor lacks role:read' })
                    )
                }
                const scope = normalizeRoleScope(input.scope)
                if (scope === null)
                    return yield* Effect.fail(
                        new RoleInvalid({
                            reason: `"${input.scope}" is not a role scope`,
                        })
                    )

                const subjectRole = yield* repository.userRole(input.subjectId)
                const builtIn = yield* this.builtInPermissions(
                    input.subjectId,
                    scope,
                    input.scopeId
                )
                const evaluated = yield* this.evaluatedGrants({
                    subjectId: input.subjectId,
                    scope,
                    scopeId: input.scopeId,
                    subjectRole,
                    builtIn,
                })
                const authzGrants = evaluated.grants
                // Fold group grants where the ladder role maps onto a project
                // role and the grant sits in the requested group/project scope;
                // everything else stays residual and is reported, never dropped.
                const groupFold = yield* this.foldGroupGrantsFor({
                    subjectId: input.subjectId,
                    scope,
                    scopeId: input.scopeId,
                    roleNames: groupRoleNamesOf(subjectRole, authzGrants),
                })
                const grants = [...authzGrants, ...groupFold.grants]
                const unattributed = unattributedSources({
                    grants,
                    groupGrants: groupFold.residual,
                    isDeclared: isPermission,
                    foldedGroupGrantIds: groupFold.foldedGroupGrantIds,
                })
                const catalog = catalogPermissionsAtScope(scope)
                const requested = input.permission?.trim() ?? null
                const toEvaluate =
                    requested !== null &&
                    !catalog.includes(requested as Permission)
                        ? [...catalog, requested as Permission]
                        : catalog
                const facts = requestFactsOf(input.subjectId, new Date(), input)
                const decisions: PermissionDecision[] = toEvaluate.map(
                    (permission) =>
                        evaluatePermission({
                            permission,
                            grants,
                            requested: {
                                scope,
                                scopeId: input.scopeId,
                            },
                            facts,
                        })
                )

                const builtInSet = new Set<string>(builtIn)
                const permissionList = decisions
                    .filter((decision) => decision.allowed)
                    .map((decision) => decision.permission)
                const custom = permissionList.filter(
                    (permission) => !builtInSet.has(permission)
                )
                const deciding = new Set(
                    decisions.flatMap((decision) =>
                        decision.allowed && decision.grantId !== null
                            ? [decision.grantId]
                            : []
                    )
                )
                const sources = [
                    ...new Set(
                        grants
                            .filter((grant) => deciding.has(grant.id))
                            .map(
                                (grant) =>
                                    `${grant.role ?? 'direct'}@${
                                        grant.scope === 'global'
                                            ? 'global'
                                            : grant.scope
                                    }${
                                        grant.scopeId === null
                                            ? ''
                                            : `:${grant.scopeId}`
                                    }`
                            )
                    ),
                ].sort()

                const violations = collectViolations({
                    selectorViolations: evaluated.violations,
                    decisions,
                })
                const explanation: RoleEffectiveExplain = {
                    subjectId: input.subjectId,
                    scope,
                    scopeId: input.scopeId,
                    permission: requested,
                    allowed:
                        requested === null
                            ? null
                            : (decisions.find(
                                  (decision) =>
                                      decision.permission === requested
                              )?.allowed ?? false),
                    builtIn: [...builtIn],
                    custom,
                    permissions: permissionList,
                    denied: deniedPermissions(decisions),
                    sources,
                    grants: grants.map(grantExplanationOf),
                    decisions: contractDecisions(decisions),
                    unattributed,
                    violations,
                }

                // The admin drawer reads this table; the append is also the retention write.
                yield* repository.appendDecisions(
                    decisionEntriesOf({
                        subjectId: input.subjectId,
                        actorRole: subjectRole,
                        scope,
                        scopeId: input.scopeId,
                        decisions,
                    })
                )
                return explanation
            })
        }

        simulate(
            input: SimulateInput
        ): ReturnType<RoleServiceShape['simulate']> {
            const repository = this.repository
            return Effect.gen({ self: this }, function* () {
                const actor = actorFromCurrent(yield* CurrentActor)
                if (!permissionsOfRole(actor.role).includes('role:read')) {
                    return yield* Effect.fail(
                        new RoleForbidden({ reason: 'actor lacks role:read' })
                    )
                }
                const scope = normalizeRoleScope(input.scope)
                if (scope === null)
                    return yield* Effect.fail(
                        new RoleInvalid({
                            reason: `"${input.scope}" is not a role scope`,
                        })
                    )
                if (scope !== 'global' && input.scopeId === null) {
                    return yield* Effect.fail(
                        new RoleInvalid({
                            reason: `a ${scope} simulation needs the resource it applies to`,
                        })
                    )
                }
                if (scope === 'global' && input.scopeId !== null) {
                    return yield* Effect.fail(
                        new RoleInvalid({
                            reason: 'a global simulation has no resource id',
                        })
                    )
                }

                const change = input.change
                const directPermissions = change.permissions.filter(
                    (permission) => permission.length > 0
                )
                if (
                    (change.roleId === null) ===
                    (directPermissions.length === 0)
                ) {
                    return yield* Effect.fail(
                        new RoleInvalid({
                            reason: 'a simulation changes either one role or a list of permissions',
                        })
                    )
                }

                const now = new Date()
                let expiresAt: Date | null = null
                if (change.expiresAt !== null) {
                    const parsed = new Date(change.expiresAt)
                    if (Number.isNaN(parsed.getTime())) {
                        return yield* Effect.fail(
                            new RoleInvalid({
                                reason: 'expiresAt is not a valid timestamp',
                            })
                        )
                    }
                    // A simulation of an already-expired grant would answer a question
                    // nobody could act on; refuse it instead of showing a no-op.
                    if (parsed.getTime() <= now.getTime()) {
                        return yield* Effect.fail(
                            new RoleInvalid({
                                reason: 'expiresAt must be in the future',
                            })
                        )
                    }
                    expiresAt = parsed
                }

                let simulatedRole: RoleRow | null = null
                let permissions: string[] = directPermissions
                if (change.roleId !== null) {
                    simulatedRole = yield* repository.findById(change.roleId)
                    if (simulatedRole === null) {
                        return yield* Effect.fail(
                            new RoleNotFound({ id: change.roleId })
                        )
                    }
                    if (
                        simulatedRole.isSystem ||
                        simulatedRole.source !== 'custom'
                    ) {
                        return yield* Effect.fail(
                            new RoleInvalid({
                                reason: 'only a custom role can be simulated',
                            })
                        )
                    }
                    if (
                        (roleScopeOfKind(simulatedRole.scope) ?? 'global') !==
                        scope
                    ) {
                        return yield* Effect.fail(
                            new RoleInvalid({
                                reason: `"${simulatedRole.name}" is a ${
                                    roleScopeOfKind(simulatedRole.scope) ??
                                    'global'
                                } role and cannot be simulated at ${scope} scope`,
                            })
                        )
                    }
                    if (
                        simulatedRole.resourceId !== null &&
                        simulatedRole.resourceId !== input.scopeId
                    ) {
                        return yield* Effect.fail(
                            new RoleInvalid({
                                reason: `"${simulatedRole.name}" is bound to ${simulatedRole.resourceId}`,
                            })
                        )
                    }
                    permissions = [...simulatedRole.permissions]
                } else {
                    for (const permission of directPermissions) {
                        if (!isPermission(permission)) {
                            return yield* Effect.fail(
                                new RoleInvalid({
                                    reason: `"${permission}" is not a permission this platform declares`,
                                })
                            )
                        }
                        if (!isPermissionAllowedAtScope(permission, scope)) {
                            return yield* Effect.fail(
                                new RoleInvalid({
                                    reason: `"${permission}" cannot be granted at ${scope} scope`,
                                })
                            )
                        }
                    }
                }

                // A preview must not show a grant the WRITE path would refuse. Only a
                // hypothetical ALLOW is an escalation; a deny and a revoke remove access.
                // No step-up and no audit here: simulate is read-only.
                if (change.kind === 'grant' && change.effect === 'allow') {
                    const mine = yield* actorPermissionsAt(
                        actor,
                        scope,
                        input.scopeId
                    )
                    const callerRank = yield* actorRank(repository, actor.role)
                    if (change.roleId !== null) {
                        if (simulatedRole === null) {
                            return yield* Effect.fail(
                                new RoleNotFound({ id: change.roleId })
                            )
                        }
                        const refusal = assertGrantable({
                            grantor: {
                                permissions: mine,
                                rank: callerRank,
                                role: actor.role,
                            },
                            request: {
                                effect: 'allow',
                                target: {
                                    kind: 'role',
                                    role: simulatedRole.name,
                                },
                                permissions,
                                scope: {
                                    kind: scopeKindOfRoleScope(scope),
                                    ...(input.scopeId === null
                                        ? {}
                                        : { id: input.scopeId }),
                                },
                                rank: simulatedRole.rank,
                                source: 'assign',
                            },
                        })
                        if (refusal !== null) {
                            return yield* Effect.fail(
                                new RoleForbidden({ reason: refusal.message })
                            )
                        }
                    } else {
                        // Same predicate the writer uses for a direct grant: every
                        // permission must already be the actor's at this scope.
                        const refusal = assertGrantable({
                            grantor: {
                                permissions: mine,
                                rank: callerRank,
                                role: actor.role,
                            },
                            request: {
                                effect: 'allow',
                                target: {
                                    kind: 'permission',
                                    permission: directPermissions[0] ?? '',
                                },
                                permissions: directPermissions,
                                scope: {
                                    kind: scopeKindOfRoleScope(scope),
                                    ...(input.scopeId === null
                                        ? {}
                                        : { id: input.scopeId }),
                                },
                                source: 'assign',
                            },
                        })
                        if (refusal !== null) {
                            return yield* Effect.fail(
                                new RoleForbidden({ reason: refusal.message })
                            )
                        }
                    }
                }

                const subjectRole = yield* repository.userRole(input.subjectId)
                const builtIn = yield* this.builtInPermissions(
                    input.subjectId,
                    scope,
                    input.scopeId
                )
                const currentEvaluated = yield* this.evaluatedGrants({
                    subjectId: input.subjectId,
                    scope,
                    scopeId: input.scopeId,
                    subjectRole,
                    builtIn,
                })
                const currentAuthzGrants = currentEvaluated.grants
                const beforeFold = yield* this.foldGroupGrantsFor({
                    subjectId: input.subjectId,
                    scope,
                    scopeId: input.scopeId,
                    roleNames: groupRoleNamesOf(
                        subjectRole,
                        currentAuthzGrants
                    ),
                })
                const currentGrants = [
                    ...currentAuthzGrants,
                    ...beforeFold.grants,
                ]
                const catalog = catalogPermissionsAtScope(scope)
                const facts = requestFactsOf(input.subjectId, now, input)
                const beforeDecisions = catalog.map((permission) =>
                    evaluatePermission({
                        permission,
                        grants: currentGrants,
                        requested: { scope, scopeId: input.scopeId },
                        facts,
                    })
                )

                const changeGrant: EvaluatedGrant = {
                    id: 'simulation',
                    roleId: change.roleId,
                    source: change.roleId === null ? 'direct' : 'role',
                    role: simulatedRole?.name ?? null,
                    roleScope: scope,
                    permissions,
                    scope,
                    scopeId: input.scopeId,
                    effect: change.effect,
                    expiresAt,
                    notBefore: null,
                    condition: change.condition,
                    inherited: false,
                }
                const nextAuthzGrants =
                    change.kind === 'grant'
                        ? [...currentAuthzGrants, changeGrant]
                        : currentAuthzGrants.filter((grant) => {
                              if (grant.source === 'built-in') return true
                              if (change.roleId !== null)
                                  return !(
                                      grant.source === 'role' &&
                                      grant.roleId === change.roleId
                                  )
                              return !(
                                  grant.source === 'direct' &&
                                  directPermissions.every((permission) =>
                                      grant.permissions.includes(permission)
                                  )
                              )
                          })
                // POST-change role names decide which role-subject group grants
                // belong to the hypothetical state; folded group grants are then
                // evaluated with the same explicit request facts as before.
                const afterFold = yield* this.foldGroupGrantsFor({
                    subjectId: input.subjectId,
                    scope,
                    scopeId: input.scopeId,
                    roleNames: groupRoleNamesOf(subjectRole, nextAuthzGrants),
                })
                const nextGrants = [...nextAuthzGrants, ...afterFold.grants]
                const afterDecisions = catalog.map((permission) =>
                    evaluatePermission({
                        permission,
                        grants: nextGrants,
                        requested: { scope, scopeId: input.scopeId },
                        facts,
                    })
                )
                const unattributed = unattributedSources({
                    grants: nextGrants,
                    groupGrants: afterFold.residual,
                    isDeclared: isPermission,
                    foldedGroupGrantIds: afterFold.foldedGroupGrantIds,
                })
                const violations = collectViolations({
                    selectorViolations: currentEvaluated.violations,
                    decisions: afterDecisions,
                })

                const before = beforeDecisions
                    .filter((decision) => decision.allowed)
                    .map((decision) => decision.permission)
                const after = afterDecisions
                    .filter((decision) => decision.allowed)
                    .map((decision) => decision.permission)
                const beforeSet = new Set(before)
                const afterSet = new Set(after)

                // Deliberately NO write here: no grant, no audit, no epoch, no decision
                // row. A simulation answers "what would happen", and the ledger records
                // real decisions (explain), not hypotheticals.
                return {
                    subjectId: input.subjectId,
                    scope,
                    scopeId: input.scopeId,
                    applied: false as const,
                    before,
                    after,
                    added: after.filter(
                        (permission) => !beforeSet.has(permission)
                    ),
                    removed: before.filter(
                        (permission) => !afterSet.has(permission)
                    ),
                    denied: deniedPermissions(afterDecisions),
                    decisions: contractDecisions(afterDecisions),
                    unattributed,
                    violations,
                }
            })
        }

        decisions(limit: number): ReturnType<RoleServiceShape['decisions']> {
            const repository = this.repository
            return Effect.gen(function* () {
                const actor = actorFromCurrent(yield* CurrentActor)
                if (!permissionsOfRole(actor.role).includes('role:read')) {
                    return yield* Effect.fail(
                        new RoleForbidden({ reason: 'actor lacks role:read' })
                    )
                }
                const rows = yield* repository.recentDecisions(limit)
                return {
                    items: rows.map((row) => ({
                        id: row.id,
                        at: row.at.toISOString(),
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
                    })),
                    bounded: DECISION_LOG_LIMIT,
                }
            })
        }

        private evaluatedGrants(input: {
            readonly subjectId: string
            readonly scope: RoleScope
            readonly scopeId: string | null
            readonly subjectRole: string | null
            readonly builtIn: readonly string[]
        }): Effect.Effect<
            {
                readonly grants: EvaluatedGrant[]
                readonly violations: AccessViolation[]
            },
            never,
            RoleRepository | DatabasePort | ProjectAccessService
        > {
            const repository = this.repository
            return Effect.gen(function* () {
                const rows = yield* repository.listSubjectGrants(
                    input.subjectId
                )
                const grants: EvaluatedGrant[] = []
                const violations: AccessViolation[] = []
                // The built-in pseudo-grant carries the SCOPED set (platform role ∪
                // project membership): a project owner's `service:deploy` must be
                // explainable, not silently dropped because it is not a platform
                // capability. The scope intersection still applies in the evaluator.
                if (input.builtIn.length > 0) {
                    grants.push({
                        id: `built-in:${input.subjectRole ?? 'scope'}`,
                        roleId: null,
                        source: 'built-in',
                        role: input.subjectRole,
                        roleScope: input.scope,
                        permissions:
                            input.scope === 'global'
                                ? [...input.builtIn]
                                : permissionsAllowedAtScope(
                                      input.builtIn,
                                      input.scope
                                  ),
                        scope: input.scope,
                        scopeId: input.scopeId,
                        effect: 'allow',
                        expiresAt: null,
                        notBefore: null,
                        condition: null,
                        inherited: false,
                    })
                }
                const requested = {
                    scope: input.scope,
                    scopeId: input.scopeId,
                }
                const selectorRows = rows.filter(
                    (row) => row.scope === 'node_selector'
                )
                const regularRows = rows.filter(
                    (row) =>
                        row.scope !== 'node_selector' &&
                        (row.scopeSelector === null ||
                            row.scopeSelector === undefined)
                )
                for (const row of regularRows) {
                    const grant = evaluatedGrantOf(row, {
                        scope: roleScopeOfKind(row.scope) ?? 'global',
                        scopeId: row.scopeId,
                        inherited: false,
                    })
                    if (grantAppliesAt(grant, requested)) grants.push(grant)
                }
                if (selectorRows.length > 0) {
                    let inventory: NodeInventoryResult
                    if (typeof repository.listNodeInventory === 'function') {
                        inventory = yield* repository.listNodeInventory()
                    } else {
                        inventory = {
                            ok: false,
                            reason: 'cluster_nodes node inventory reader is unavailable',
                        }
                    }
                    for (const row of selectorRows) {
                        if (!inventory.ok) {
                            violations.push(
                                nodeSelectorUnresolvedViolation({
                                    grantId: row.id,
                                    detail: `cluster_nodes node inventory is unavailable: ${inventory.reason}`,
                                })
                            )
                            continue
                        }
                        const resolution = resolveNodeSelector(
                            row.scopeSelector,
                            inventory.nodes
                        )
                        if (!resolution.ok) {
                            violations.push(
                                nodeSelectorUnresolvedViolation({
                                    grantId: row.id,
                                    detail: `node selector could not be resolved: ${resolution.reason}`,
                                })
                            )
                            continue
                        }
                        if (resolution.nodeIds.length === 0) {
                            violations.push(
                                nodeSelectorUnresolvedViolation({
                                    grantId: row.id,
                                    detail: 'node selector matched no active node in cluster_nodes node inventory',
                                })
                            )
                            continue
                        }
                        const roleScope =
                            roleScopeOfKind(row.roleScope) ?? 'node'
                        for (const nodeId of resolution.nodeIds) {
                            const grant = evaluatedGrantOf(row, {
                                scope: 'node',
                                scopeId: nodeId,
                                inherited: false,
                            })
                            grants.push({
                                ...grant,
                                id: `${grant.id}:${nodeId}`,
                                roleScope,
                            })
                        }
                    }
                }
                // A project grant is inherited by the environments under it. The gate
                // walks the lineage; the preview folds the parent grant into the
                // requested environment so the drawer shows where the access came from.
                if (input.scope === 'environment' && input.scopeId !== null) {
                    const access = yield* ProjectAccessService
                    const projectId = yield* access.environmentProjectId(
                        input.scopeId
                    )
                    if (projectId !== null) {
                        for (const row of regularRows) {
                            if (
                                roleScopeOfKind(row.scope) !== 'project' ||
                                row.scopeId !== projectId
                            ) {
                                continue
                            }
                            grants.push(
                                evaluatedGrantOf(row, {
                                    scope: 'environment',
                                    scopeId: input.scopeId,
                                    inherited: true,
                                })
                            )
                        }
                    }
                }
                return { grants, violations }
            })
        }

        private foldGroupGrantsFor(input: {
            readonly subjectId: string
            readonly scope: RoleScope
            readonly scopeId: string | null
            readonly roleNames: readonly string[]
        }): Effect.Effect<
            ReturnType<typeof foldGroupGrants>,
            never,
            RoleRepository | DatabasePort | ProjectAccessService
        > {
            const repository = this.repository
            return Effect.gen(function* () {
                const groupGrants = yield* repository.listSubjectGroupGrants(
                    input.subjectId,
                    input.roleNames
                )
                let eligibleGroupIds: readonly string[] = []
                if (input.scopeId !== null) {
                    if (input.scope === 'group') {
                        eligibleGroupIds = yield* repository.groupChain(
                            input.scopeId,
                            8
                        )
                    } else if (input.scope === 'project') {
                        const root = yield* repository.projectRootGroupId(
                            input.scopeId
                        )
                        if (root !== null) eligibleGroupIds = [root]
                    } else if (input.scope === 'environment') {
                        const access = yield* ProjectAccessService
                        const projectId = yield* access.environmentProjectId(
                            input.scopeId
                        )
                        if (projectId !== null) {
                            const root =
                                yield* repository.projectRootGroupId(projectId)
                            if (root !== null) eligibleGroupIds = [root]
                        }
                    }
                }
                return foldGroupGrants({
                    groupGrants,
                    requested: {
                        scope: input.scope,
                        scopeId: input.scopeId,
                    },
                    eligibleGroupIds,
                })
            })
        }

        private assertWriter(
            actorRole: string
        ): Effect.Effect<void, RoleForbidden> {
            if (!permissionsOfRole(actorRole).includes('role:write')) {
                return Effect.fail(
                    new RoleForbidden({ reason: 'actor lacks role:write' })
                )
            }
            return Effect.void
        }

        private assertAssigner(
            actorRole: string
        ): Effect.Effect<void, RoleForbidden> {
            if (!permissionsOfRole(actorRole).includes('role:assign')) {
                return Effect.fail(
                    new RoleForbidden({ reason: 'actor lacks role:assign' })
                )
            }
            return Effect.void
        }

        private assertStepUp(): Effect.Effect<
            void,
            RoleForbidden,
            CurrentActor | DatabasePort | StepUpService
        > {
            return Effect.gen(function* () {
                const stepUp = yield* StepUpService
                yield* stepUp.assertCritical().pipe(
                    Effect.mapError(
                        () =>
                            new RoleForbidden({
                                reason: 'a fresh passkey proof is required to manage roles',
                            })
                    )
                )
            })
        }

        private builtInPermissions(
            subjectId: string,
            scope: RoleScope,
            scopeId: string | null
        ): Effect.Effect<
            readonly Permission[],
            never,
            DatabasePort | ProjectAccessService | RoleRepository
        > {
            const repository = this.repository
            return Effect.gen(function* () {
                const roleName = yield* repository.userRole(subjectId)
                const platform: readonly Permission[] =
                    roleName === null ? [] : permissionsOfRole(roleName)
                if (scope === 'global') return platform
                if (scope === 'node') {
                    return permissionsAllowedAtScope(platform, 'node')
                }
                const access = yield* ProjectAccessService
                const projectId =
                    scope === 'project'
                        ? scopeId
                        : scopeId === null
                          ? null
                          : yield* access.environmentProjectId(scopeId)
                const project =
                    projectId === null
                        ? []
                        : yield* access.projectPermissions(subjectId, projectId)
                return scope === 'project'
                    ? ([...new Set([...platform, ...project])] as Permission[])
                    : permissionsAllowedAtScope(
                          [...platform, ...project],
                          'environment'
                      )
            })
        }

        private reloadCatalogue(): Effect.Effect<
            void,
            never,
            DatabasePort | RoleRepository
        > {
            const repository = this.repository
            return Effect.gen(function* () {
                const catalogue = yield* repository.loadCatalogue()
                installRoleSnapshot(
                    catalogue.epoch,
                    catalogue.roles,
                    catalogue.assignments,
                    catalogue.violations ?? []
                )
            })
        }
    }
}
