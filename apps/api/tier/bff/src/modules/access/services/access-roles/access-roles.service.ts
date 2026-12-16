import { Context, Effect } from 'effect'

import type {
    AccessDecisionPage,
    AccessEffectiveExplain,
    AccessRoleAssignment,
    AccessRoleCapabilityDiff,
    AccessRoleEffective,
    AccessRoleScopeOption,
    AccessRoleScopeOptions,
    AccessRoles,
    AccessRoleTemplates,
    AccessSimulation,
} from '@deployer/bff-contracts'
import { nodesContract } from '@deployer/fleet-contracts'

import { ServiceClients } from '@/clients/service-clients'
import {
    IdentityReadsPort,
    ProjectReadsPort,
} from '@/clients/service-clients.clients.port'

import {
    optional,
    type Section,
} from '../../../../shared/screen-read/services/screen-read.service'
import {
    buildCatalog,
    isGrantable,
    toAssignmentRow,
    toRoleBase,
    toRoleCapabilityDiff,
    toRoleDecision,
    toRoleEffectiveExplain,
    toRoleSimulation,
    toRoleTemplate,
    viewerOf,
} from '../../access.mapper'
import { readRoleCatalogue, unreadSources } from '../../access.reads'

/** A new custom role as the screen sends it. */
export interface RoleDraft {
    name: string
    label: string
    rank: number
    description: string | null
    scope: 'global' | 'project' | 'group' | 'environment' | 'node'
    resourceId: string | null
    permissions: string[]
    /** The template the editor started from; provenance forwarded on create only. */
    template?: string | null | undefined
}

/** The fields of a role that may change; the name never does. */
export interface RolePatch {
    label?: string | undefined
    rank?: number | undefined
    description?: string | null | undefined
    scope?: 'global' | 'project' | 'group' | 'environment' | 'node' | undefined
    resourceId?: string | null | undefined
    permissions?: string[] | undefined
}

/** The scope a role, grant or decision is declared at. */
export type RoleScope = RoleDraft['scope']

/** One effective-access question: a subject, a scope, and optionally the permission to explain. */
export interface EffectiveExplainQuery {
    subjectId: string
    scope: RoleScope
    scopeId?: string | undefined
    permission?: string | undefined
    /** Explicit preview facts; never inferred from the admin's own request. */
    requestIp?: string | undefined
    requestEnvironmentKind?: string | undefined
}

/** A hypothetical grant or revoke. Forwarded whole; identity answers and persists nothing. */
export interface SimulationDraft {
    subjectId: string
    scope: RoleScope
    scopeId?: string | undefined
    /** Explicit preview facts; never inferred from the admin's own request. */
    requestIp?: string | undefined
    requestEnvironmentKind?: string | undefined
    change: {
        kind: 'grant' | 'revoke'
        roleId: string | null
        permissions: string[]
        effect: 'allow' | 'deny'
        expiresAt: string | null
        condition: {
            kind:
                | 'owner'
                | 'environment'
                | 'time'
                | 'ip'
                | 'cidr'
                | 'ip-range'
                | 'weekday'
            params: Record<string, unknown>
        } | null
    }
}

/** The scope picker's choices, composed from the services that own them. */
function readScopeOptions(
    sections: Section[]
): Effect.Effect<
    AccessRoleScopeOptions,
    never,
    ProjectReadsPort | ServiceClients
> {
    return Effect.gen(function* () {
        const projects = yield* ProjectReadsPort
        const clients = yield* ServiceClients

        const page = yield* optional(
            sections,
            'projects',
            projects.effect.project.list({
                query: { limit: 50, offset: 0 },
            })
        )
        const projectRows = page?.data ?? []

        const environments = yield* Effect.all(
            projectRows.map((project) =>
                optional(
                    sections,
                    'environments',
                    projects.effect.project.listEnvironments({
                        params: { id: project.id },
                        query: {},
                    })
                )
            ),
            { concurrency: 'unbounded' }
        )

        const fleet = clients.effectFor('fleet', nodesContract)
        const nodes = yield* optional(sections, 'nodes', fleet.listServers({}))

        const options: AccessRoleScopeOption[] = [
            ...projectRows.map((project) => ({
                id: project.id,
                label: project.name,
                scope: 'project' as const,
                parentId: null,
            })),
            ...environments.flatMap((environment) =>
                environment === null
                    ? []
                    : environment.environments.map((row) => ({
                          id: row.id,
                          label: row.name,
                          scope: 'environment' as const,
                          parentId: row.projectId,
                      }))
            ),
            ...(nodes?.items ?? []).map((node) => ({
                id: node.nodeId,
                label: node.displayName ?? node.serverUrl,
                scope: 'node' as const,
                parentId: null,
            })),
        ]

        return { options, notChecked: unreadSources(sections) }
    })
}

/**
 * The role catalogue and its editor.
 *
 * ── WHY THE CATALOGUE IS FOLDED INTO THE LIST ───────────────────────────────
 * The matrix and the editor both need the permissions the platform declares. That vocabulary is
 * code, not data, so it ships with the roles: the screen never imports the permission table and
 * cannot claim a capability the server does not know. `grantable` on each permission already
 * accounts for what the caller holds, because the service refuses a grant its actor lacks.
 *
 * ── WHY HOLDS ARE A SERVER FACT ─────────────────────────────────────────────
 * Identity reports the accounts holding a built-in role and the live assignments of a custom one,
 * in the same read as the catalogue. The BFF does not run one count query per role.
 */
class AccessRolesServiceImpl {
    list(viewerId: string, roleName: string | null) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            const sections: Section[] = []

            const [roles, assignments, viewerEffective, directory] =
                yield* Effect.all(
                    [
                        optional(sections, 'roles', readRoleCatalogue()),
                        optional(
                            sections,
                            'roles',
                            identity.effect.role.assignments({ query: {} })
                        ),
                        optional(
                            sections,
                            'roles',
                            identity.effect.role.effective({
                                query: { subjectId: viewerId, scope: 'global' },
                            })
                        ),
                        optional(
                            sections,
                            'accounts',
                            identity.effect.user.list({
                                query: { limit: 100, offset: 0 },
                            })
                        ),
                    ] as const,
                    { concurrency: 'unbounded' }
                )
            if (roles === null) {
                const unread: AccessRoles = {
                    roles: [],
                    catalog: [],
                    assignments: [],
                    notChecked: unreadSources(sections),
                }
                return unread
            }

            const viewer = viewerOf(viewerId, roleName, roles)
            const capabilities =
                viewerEffective?.permissions ?? viewer.capabilities
            const assignmentRows = assignments?.data ?? []
            const people = new Map(
                (directory?.data ?? []).map((entry) => [
                    entry.id,
                    `${entry.name} <${entry.email}>`,
                ])
            )

            const answer: AccessRoles = {
                roles: roles
                    .filter((role) => role.scope === 'global' || !role.isSystem)
                    .sort((left, right) => {
                        const leftPlatform = left.scope === 'global'
                        const rightPlatform = right.scope === 'global'
                        if (leftPlatform !== rightPlatform) {
                            return leftPlatform ? -1 : 1
                        }
                        return right.rank - left.rank
                    })
                    .map((role) => ({
                        ...toRoleBase(role),
                        holders: role.assignedCount,
                        grantable: isGrantable(role, viewer.rank, capabilities),
                    })),
                catalog: buildCatalog(new Set(capabilities)),
                assignments: assignmentRows.map((row) =>
                    toAssignmentRow(
                        {
                            ...row,
                            roleScope: row.roleScope,
                            scope: row.scope,
                        },
                        people.get(row.subjectId) ?? row.subjectId,
                        null
                    )
                ),
                notChecked: unreadSources(sections),
            }
            return answer
        })
    }

    create(draft: RoleDraft) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            const created = yield* identity.effect.role.create({
                name: draft.name,
                scope: draft.scope,
                resourceId: draft.resourceId,
                rank: draft.rank,
                label: draft.label,
                description: draft.description,
                permissions: draft.permissions,
                template: draft.template ?? null,
            })
            return toRoleBase(created)
        })
    }

    update(id: string, patch: RolePatch) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            const updated = yield* identity.effect.role.update({
                params: { id },
                body: {
                    ...(patch.label === undefined
                        ? {}
                        : { label: patch.label }),
                    ...(patch.rank === undefined ? {} : { rank: patch.rank }),
                    ...(patch.description === undefined
                        ? {}
                        : { description: patch.description }),
                    ...(patch.scope === undefined
                        ? {}
                        : { scope: patch.scope }),
                    ...(patch.resourceId === undefined
                        ? {}
                        : { resourceId: patch.resourceId }),
                    ...(patch.permissions === undefined
                        ? {}
                        : { permissions: patch.permissions }),
                },
            })
            return toRoleBase(updated)
        })
    }

    remove(id: string) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            yield* identity.effect.role.delete({ params: { id } })
            return { deleted: true as const }
        })
    }

    assignments(query: { subjectId?: string; roleId?: string }) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            const rows = yield* identity.effect.role.assignments({ query })
            return {
                assignments: rows.data.map((row): AccessRoleAssignment =>
                    toAssignmentRow(row, row.subjectId)
                ),
            }
        })
    }

    assign(input: {
        subjectType: 'user' | 'organization'
        subjectId: string
        roleId: string
        scope: 'global' | 'project' | 'group' | 'environment' | 'node'
        scopeId: string | null
        effect: 'allow' | 'deny'
        expiresAt: string | null
        condition: {
            kind:
                | 'owner'
                | 'environment'
                | 'time'
                | 'ip'
                | 'cidr'
                | 'ip-range'
                | 'weekday'
            params: Record<string, unknown>
        } | null
        reason: string | null
    }) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            const row = yield* identity.effect.role.assign(input)
            return toAssignmentRow(row, row.subjectId)
        })
    }

    unassign(id: string) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            yield* identity.effect.role.unassign({ params: { id } })
            return { revoked: true as const }
        })
    }

    effective(query: {
        subjectId: string
        scope: 'global' | 'project' | 'group' | 'environment' | 'node'
        scopeId?: string | undefined
    }): Effect.Effect<AccessRoleEffective, unknown, IdentityReadsPort> {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            return yield* identity.effect.role.effective({
                query: {
                    subjectId: query.subjectId,
                    scope: query.scope,
                    ...(query.scopeId === undefined
                        ? {}
                        : { scopeId: query.scopeId }),
                },
            })
        })
    }

    /** The templates a custom role can start from. Identity owns the catalogue and its refusals. */
    templates(
        scope?: RoleScope
    ): Effect.Effect<AccessRoleTemplates, unknown, IdentityReadsPort> {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            const page = yield* identity.effect.role.templates({
                params: undefined,
                query: scope === undefined ? {} : { scope },
                body: undefined,
                headers: undefined,
            })
            return { templates: page.templates.map(toRoleTemplate) }
        })
    }

    /** What one template would add, remove and retain, measured by identity against the role. */
    templateDiff(
        slug: string,
        roleId?: string
    ): Effect.Effect<AccessRoleCapabilityDiff, unknown, IdentityReadsPort> {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            const diff = yield* identity.effect.role.templateDiff({
                params: { slug },
                query: roleId === undefined ? {} : { roleId },
                body: undefined,
                headers: undefined,
            })
            return toRoleCapabilityDiff(diff)
        })
    }

    /** Why a subject holds what it holds. Identity merges the grants; the BFF only reshapes. */
    effectiveExplain(
        query: EffectiveExplainQuery
    ): Effect.Effect<AccessEffectiveExplain, unknown, IdentityReadsPort> {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            const explain = yield* identity.effect.role.explain({
                params: undefined,
                query: {
                    subjectId: query.subjectId,
                    scope: query.scope,
                    ...(query.scopeId === undefined
                        ? {}
                        : { scopeId: query.scopeId }),
                    ...(query.permission === undefined
                        ? {}
                        : { permission: query.permission }),
                    ...(query.requestIp === undefined
                        ? {}
                        : { requestIp: query.requestIp }),
                    ...(query.requestEnvironmentKind === undefined
                        ? {}
                        : {
                              requestEnvironmentKind:
                                  query.requestEnvironmentKind,
                          }),
                },
                body: undefined,
                headers: undefined,
            })
            return toRoleEffectiveExplain(explain)
        })
    }

    /**
     * Preview a grant or revoke. This is the one POST in the module that writes nothing: identity
     * evaluates the hypothetical against the same merge the gate uses and answers `applied: false`.
     */
    simulate(
        input: SimulationDraft
    ): Effect.Effect<AccessSimulation, unknown, IdentityReadsPort> {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            const preview = yield* identity.effect.role.simulate({
                subjectId: input.subjectId,
                scope: input.scope,
                ...(input.scopeId === undefined
                    ? {}
                    : { scopeId: input.scopeId }),
                ...(input.requestIp === undefined
                    ? {}
                    : { requestIp: input.requestIp }),
                ...(input.requestEnvironmentKind === undefined
                    ? {}
                    : {
                          requestEnvironmentKind: input.requestEnvironmentKind,
                      }),
                change: input.change,
            })
            return toRoleSimulation(preview)
        })
    }

    /** Identity's recent recorded decisions (explain path). Read-only; identity writes the log. */
    decisions(
        limit: number
    ): Effect.Effect<AccessDecisionPage, unknown, IdentityReadsPort> {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            const page = yield* identity.effect.role.decisions({
                params: undefined,
                query: { limit },
                body: undefined,
                headers: undefined,
            })
            return {
                items: page.items.map(toRoleDecision),
                bounded: page.bounded,
            }
        })
    }

    scopeOptions(): Effect.Effect<
        AccessRoleScopeOptions,
        never,
        ProjectReadsPort | ServiceClients
    > {
        const sections: Section[] = []
        return readScopeOptions(sections)
    }
}

export type AccessRolesServiceShape = AccessRolesServiceImpl

/** A `Context.Service`, so a procedure `yield*`s it instead of taking it in a constructor. */
export class AccessRolesService extends Context.Service<
    AccessRolesService,
    AccessRolesServiceShape
>()('bff/AccessRolesService') {
    static readonly live = AccessRolesServiceImpl
}
