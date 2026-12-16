import { randomUUID } from 'node:crypto'

import { and, asc, eq, isNull, sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { fromAbortable } from '@n0safe-labs/effect-core'

import type {
    OrganizationRole,
    OrganizationRoleBindingScopeType,
    OrganizationRoleBindingSubjectType,
} from '@deployer/identity-contracts'
import {
    organizationRoleBinding,
    scimGroups,
} from '@deployer/schema/global/identity/index'
import { projects, services } from '@deployer/schema/global/project/deployment'
import { environments } from '@deployer/schema/global/project/environment'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { OrganizationRepositoryFailure } from '../organization.errors'

export type RoleBindingRecord = {
    readonly id: string
    readonly organizationId: string
    readonly subjectType: OrganizationRoleBindingSubjectType
    readonly subjectId: string
    readonly role: OrganizationRole
    readonly scopeType: OrganizationRoleBindingScopeType
    readonly scopeId: string | null
    readonly grantedBy: string | null
    readonly createdAt: Date
    readonly updatedAt: Date
}

export type RoleBindingFilters = {
    readonly subjectType?: OrganizationRoleBindingSubjectType | undefined
    readonly subjectId?: string | undefined
    readonly scopeType?: OrganizationRoleBindingScopeType | undefined
    readonly scopeId?: string | undefined
}

export type RoleBindingScopeTarget = {
    readonly scopeType: Exclude<
        OrganizationRoleBindingScopeType,
        'organization'
    >
    readonly scopeId: string
    /** The target's own project id, or its parent project for environment/service. */
    readonly projectId: string
}

export type CreateRoleBindingInput = {
    readonly organizationId: string
    readonly subjectType: OrganizationRoleBindingSubjectType
    readonly subjectId: string
    readonly role: OrganizationRole
    readonly scopeType: OrganizationRoleBindingScopeType
    readonly scopeId: string | null
    readonly grantedBy: string | null
}

export type OrganizationRoleBindingRepositoryShape = {
    readonly list: (
        organizationId: string,
        filters?: RoleBindingFilters
    ) => Effect.Effect<
        RoleBindingRecord[],
        OrganizationRepositoryFailure,
        DatabasePort
    >
    readonly findById: (
        organizationId: string,
        id: string
    ) => Effect.Effect<
        RoleBindingRecord | null,
        OrganizationRepositoryFailure,
        DatabasePort
    >
    readonly findDuplicate: (
        input: Omit<CreateRoleBindingInput, 'grantedBy'>
    ) => Effect.Effect<
        RoleBindingRecord | null,
        OrganizationRepositoryFailure,
        DatabasePort
    >
    /** Null on a unique-constraint collision (the partial or full unique index). */
    readonly insert: (
        input: CreateRoleBindingInput
    ) => Effect.Effect<
        RoleBindingRecord | null,
        OrganizationRepositoryFailure,
        DatabasePort
    >
    readonly delete: (
        organizationId: string,
        id: string
    ) => Effect.Effect<boolean, OrganizationRepositoryFailure, DatabasePort>
    /** SCIM group ids whose local user array contains this user id. */
    readonly groupIdsForUser: (
        userId: string
    ) => Effect.Effect<string[], OrganizationRepositoryFailure, DatabasePort>
    /**
     * Verify a narrow scope target exists inside the organization. Returns null
     * when the row is absent or belongs to another tenant.
     */
    readonly scopeTarget: (
        organizationId: string,
        scopeType: Exclude<OrganizationRoleBindingScopeType, 'organization'>,
        scopeId: string
    ) => Effect.Effect<
        RoleBindingScopeTarget | null,
        OrganizationRepositoryFailure,
        DatabasePort
    >
}

function attempt<T>(
    operation: (signal: AbortSignal) => Promise<T>
): Effect.Effect<T, OrganizationRepositoryFailure> {
    return fromAbortable(
        operation,
        (cause) => new OrganizationRepositoryFailure({ cause })
    )
}

function isUniqueViolation(cause: unknown): boolean {
    if (typeof cause !== 'object' || cause === null) return false
    const record = cause as Record<string, unknown>
    const code = record.code
    const message = record.message
    return (
        code === '23505' ||
        code === 'SQLITE_CONSTRAINT_UNIQUE' ||
        (typeof message === 'string' &&
            message.includes('UNIQUE constraint failed'))
    )
}

function toRecord(
    row: typeof organizationRoleBinding.$inferSelect
): RoleBindingRecord {
    return {
        id: row.id,
        organizationId: row.organizationId,
        subjectType: row.subjectType as OrganizationRoleBindingSubjectType,
        subjectId: row.subjectId,
        role: row.role as OrganizationRole,
        scopeType: row.scopeType as OrganizationRoleBindingScopeType,
        scopeId: row.scopeId,
        grantedBy: row.grantedBy,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

export class OrganizationRoleBindingRepository extends Context.Service<
    OrganizationRoleBindingRepository,
    OrganizationRoleBindingRepositoryShape
>()('identity/OrganizationRoleBindingRepository') {
    static readonly live = class OrganizationRoleBindingRepositoryImpl implements OrganizationRoleBindingRepositoryShape {
        list(
            organizationId: string,
            filters: RoleBindingFilters = {}
        ): ReturnType<OrganizationRoleBindingRepositoryShape['list']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                return yield* attempt(async () => {
                    const conditions = [
                        eq(
                            organizationRoleBinding.organizationId,
                            organizationId
                        ),
                    ]
                    if (filters.subjectType !== undefined) {
                        conditions.push(
                            eq(
                                organizationRoleBinding.subjectType,
                                filters.subjectType
                            )
                        )
                    }
                    if (filters.subjectId !== undefined) {
                        conditions.push(
                            eq(
                                organizationRoleBinding.subjectId,
                                filters.subjectId
                            )
                        )
                    }
                    if (filters.scopeType !== undefined) {
                        conditions.push(
                            eq(
                                organizationRoleBinding.scopeType,
                                filters.scopeType
                            )
                        )
                    }
                    if (filters.scopeId !== undefined) {
                        conditions.push(
                            eq(organizationRoleBinding.scopeId, filters.scopeId)
                        )
                    }
                    const rows = await db
                        .select()
                        .from(organizationRoleBinding)
                        .where(and(...conditions))
                        .orderBy(
                            asc(organizationRoleBinding.subjectType),
                            asc(organizationRoleBinding.subjectId),
                            asc(organizationRoleBinding.scopeType),
                            asc(organizationRoleBinding.scopeId),
                            asc(organizationRoleBinding.role),
                            asc(organizationRoleBinding.id)
                        )
                    return rows.map(toRecord)
                })
            })
        }

        findById(
            organizationId: string,
            id: string
        ): ReturnType<OrganizationRoleBindingRepositoryShape['findById']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                return yield* attempt(async () => {
                    const rows = await db
                        .select()
                        .from(organizationRoleBinding)
                        .where(
                            and(
                                eq(
                                    organizationRoleBinding.organizationId,
                                    organizationId
                                ),
                                eq(organizationRoleBinding.id, id)
                            )
                        )
                        .limit(1)
                    const row = rows[0]
                    return row === undefined ? null : toRecord(row)
                })
            })
        }

        findDuplicate(
            input: Omit<CreateRoleBindingInput, 'grantedBy'>
        ): ReturnType<OrganizationRoleBindingRepositoryShape['findDuplicate']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                return yield* attempt(async () => {
                    const conditions = [
                        eq(
                            organizationRoleBinding.organizationId,
                            input.organizationId
                        ),
                        eq(
                            organizationRoleBinding.subjectType,
                            input.subjectType
                        ),
                        eq(organizationRoleBinding.subjectId, input.subjectId),
                        eq(organizationRoleBinding.role, input.role),
                        eq(organizationRoleBinding.scopeType, input.scopeType),
                        input.scopeId === null
                            ? isNull(organizationRoleBinding.scopeId)
                            : eq(
                                  organizationRoleBinding.scopeId,
                                  input.scopeId
                              ),
                    ]
                    const rows = await db
                        .select()
                        .from(organizationRoleBinding)
                        .where(and(...conditions))
                        .limit(1)
                    const row = rows[0]
                    return row === undefined ? null : toRecord(row)
                })
            })
        }

        insert(
            input: CreateRoleBindingInput
        ): ReturnType<OrganizationRoleBindingRepositoryShape['insert']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                return yield* attempt(async () => {
                    try {
                        const rows = await db
                            .insert(organizationRoleBinding)
                            .values({
                                id: randomUUID(),
                                organizationId: input.organizationId,
                                subjectType: input.subjectType,
                                subjectId: input.subjectId,
                                role: input.role,
                                scopeType: input.scopeType,
                                scopeId: input.scopeId,
                                grantedBy: input.grantedBy,
                            })
                            .returning()
                        const row = rows[0]
                        if (row === undefined) {
                            throw new Error(
                                'insert into organization_role_binding returned no row'
                            )
                        }
                        return toRecord(row)
                    } catch (cause) {
                        if (isUniqueViolation(cause)) return null
                        throw cause
                    }
                })
            })
        }

        delete(
            organizationId: string,
            id: string
        ): ReturnType<OrganizationRoleBindingRepositoryShape['delete']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                return yield* attempt(async () => {
                    const rows = await db
                        .delete(organizationRoleBinding)
                        .where(
                            and(
                                eq(
                                    organizationRoleBinding.organizationId,
                                    organizationId
                                ),
                                eq(organizationRoleBinding.id, id)
                            )
                        )
                        .returning({ id: organizationRoleBinding.id })
                    return rows.length > 0
                })
            })
        }

        groupIdsForUser(
            userId: string
        ): ReturnType<
            OrganizationRoleBindingRepositoryShape['groupIdsForUser']
        > {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                return yield* attempt(async () => {
                    const rows = await db
                        .select({ id: scimGroups.id })
                        .from(scimGroups)
                        .where(
                            sql`${scimGroups.members} @> ${JSON.stringify([userId])}::jsonb`
                        )
                    return rows.map((row) => row.id)
                })
            })
        }

        scopeTarget(
            organizationId: string,
            scopeType: Exclude<
                OrganizationRoleBindingScopeType,
                'organization'
            >,
            scopeId: string
        ): ReturnType<OrganizationRoleBindingRepositoryShape['scopeTarget']> {
            return Effect.gen(function* () {
                const { db } = yield* DatabasePort
                return yield* attempt(async () => {
                    if (scopeType === 'project') {
                        const rows = await db
                            .select({ id: projects.id })
                            .from(projects)
                            .where(
                                and(
                                    eq(projects.organizationId, organizationId),
                                    sql`cast(${projects.id} as text) = ${scopeId}`
                                )
                            )
                            .limit(1)
                        const row = rows[0]
                        return row === undefined
                            ? null
                            : {
                                  scopeType,
                                  scopeId: row.id,
                                  projectId: row.id,
                              }
                    }
                    if (scopeType === 'environment') {
                        const rows = await db
                            .select({
                                id: environments.id,
                                projectId: environments.projectId,
                            })
                            .from(environments)
                            .where(
                                and(
                                    eq(
                                        environments.organizationId,
                                        organizationId
                                    ),
                                    sql`cast(${environments.id} as text) = ${scopeId}`
                                )
                            )
                            .limit(1)
                        const row = rows[0]
                        return row === undefined
                            ? null
                            : {
                                  scopeType,
                                  scopeId: row.id,
                                  projectId: row.projectId,
                              }
                    }
                    const rows = await db
                        .select({
                            id: services.id,
                            projectId: services.projectId,
                        })
                        .from(services)
                        .where(
                            and(
                                eq(services.organizationId, organizationId),
                                sql`cast(${services.id} as text) = ${scopeId}`
                            )
                        )
                        .limit(1)
                    const row = rows[0]
                    return row === undefined
                        ? null
                        : {
                              scopeType,
                              scopeId: row.id,
                              projectId: row.projectId,
                          }
                })
            })
        }
    }
}
