import { randomUUID } from 'crypto'

import { and, asc, count, desc, eq, ilike, inArray, ne, sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { environmentRulesSchema } from '@deployer/contracts-entities'
import { resolveNodeId } from '@deployer/env'
import { user } from '@deployer/nest-schema/global/identity/auth'
import {
    projectCollaborators,
    projects,
    services,
} from '@deployer/nest-schema/global/project/deployment'
import {
    environments,
    environmentVariables,
    variableTemplates,
    serviceEnvironments,
} from '@deployer/nest-schema/global/project/environment'
import { deployments } from '@deployer/nest-schema/global/runtime/deployment'
import { localEventOutbox } from '@deployer/nest-schema/global/runtime/runtime'
import type { ProjectListInput } from '@deployer/project-contracts/modules/project/list'
import { listBuilder } from '@deployer/shared/core/utils/drizzle-filter.utils'

import { DatabasePort } from '@project/core/database/database.port'
import { ProjectDb } from '@project/core/database/project-db'

import { ProjectConflict } from '../domain/project.errors'
import { attempt } from '../project-effects'

import {
    transformCollaborator,
    transformEnvironment,
    transformProject,
    transformTemplate,
} from './project.repository.mappers'

import type {
    CollaboratorCreateInput,
    CollaboratorUpdateInput,
    EnvironmentCreateInput,
    EnvironmentUpdateInput,
    EnvironmentVariableCreateInput,
    EnvironmentVariableUpdateInput,
    ProjectCreateInput,
    ProjectStats,
    ProjectUpdateInput,
    TemplateCreateInput,
    TemplateUpdateInput,
} from './project.repository.types'

/** The four environments every new project starts with (PROJ-060). */
const DEFAULT_ENVIRONMENT_SEEDS = [
    { name: 'production', type: 'production', kind: 'stable' },
    { name: 'staging', type: 'staging', kind: 'stable' },
    { name: 'preview', type: 'preview', kind: 'preview' },
    { name: 'development', type: 'development', kind: 'stable' },
] as const

const defaultEnvironmentRules = environmentRulesSchema.parse({})

function buildDomainEventEnvelope(input: {    aggregateType: string
    aggregateId: string
    eventType: string
    payload: Record<string, unknown>
}): Record<string, unknown> {
    return {
        eventId: randomUUID(),
        aggregateType: input.aggregateType,
        aggregateId: input.aggregateId,
        eventType: input.eventType,
        version: '1',
        occurredAt: new Date().toISOString(),
        payload: input.payload,
        metadata: {
            source: 'project.repository',
        },
    }
}

/** The `project.<event>` outbox row, written in the same transaction as the change it announces. */
function outboxRow(
    eventType: string,
    aggregate: { id: string },
    payload: Record<string, unknown>
) {
    return {
        id: randomUUID(),
        nodeId: resolveNodeId(),
        topic: eventType,
        payload: buildDomainEventEnvelope({
            aggregateType: 'project',
            aggregateId: aggregate.id,
            eventType,
            payload,
        }),
        state: 'pending' as const,
        retryCount: 0,
        nextRetryAt: new Date(),
        createdAt: new Date(),
        updatedAt: new Date(),
    }
}

/** Drizzle implementation of the projects aggregate. No constructor DI: every method yields `DatabasePort`. */
export class ProjectStoreImpl {
    // ========================================
    // PROJECT CRUD
    // ========================================

    findMany(input: ProjectListInput = {} as ProjectListInput) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                /**
                 * Archive state lives in the `metadata` JSONB, so it has no column the
                 * filter config can name. `isArchived` is a synthetic key resolved below
                 * and forced here unless the caller asked for `?archived=1`.
                 */
                type ProjectFilter = NonNullable<ProjectListInput['filter']> & {
                    isArchived?: { operator: 'eq'; value: true }
                }
                const filter: ProjectFilter = { ...(input.filter ?? {}) }
                if (input.archived !== true) {
                    filter.isArchived = { operator: 'eq', value: true }
                }
                const sort = input.sortBy ?? 'createdAt'
                const direction = input.sortDirection ?? 'desc'
                const limit = input.limit
                const offset = input.offset

                const result = await listBuilder(filter)
                    .filter({
                        id: ({ operator, value }) => {
                            if (operator === 'eq') return eq(projects.id, value)
                        },
                        name: ({ operator, value }) => {
                            switch (operator) {
                                case 'eq':
                                    return eq(projects.name, value)
                                case 'like':
                                    return ilike(projects.name, `%${value}%`)
                                case 'ilike':
                                    return ilike(projects.name, `%${value}%`)
                            }
                        },
                        ownerId: ({ operator, value }) => {
                            if (operator === 'eq')
                                return eq(projects.ownerId, value)
                        },
                        // Membership = owner OR collaborator. The correlated EXISTS
                        // keeps the filter in SQL, so pagination and the count stay
                        // correct without loading every accessible id first.
                        memberId: ({ value }) =>
                            sql`(${projects.ownerId} = ${value} or exists (
                                select 1 from ${projectCollaborators}
                                where ${projectCollaborators.projectId} = ${projects.id}
                                  and ${projectCollaborators.userId} = ${value}
                            ))`,
                        // `archivedAt` is written into `metadata` by `update()`, so the
                        // "not archived" test reads the key rather than a column.
                        isArchived: () =>
                            sql`${projects.metadata}->>'archivedAt' is null`,
                    })
                    .order(
                        sort,
                        direction,
                        {
                            name: projects.name,
                            createdAt: projects.createdAt,
                            updatedAt: projects.updatedAt,
                        },
                        projects.createdAt
                    )
                    .pagination({ limit, offset })
                    .execute(db, projects)

                return {
                    data: result.data.map(transformProject),
                    meta: result.meta,
                }
            })
        })
    }

    findById(id: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const [row] = await db
                    .select()
                    .from(projects)
                    .where(eq(projects.id, id))
                    .limit(1)
                return row ? transformProject(row) : null
            })
        })
    }

    /**
     * The ids of every project the user may read: owned, or shared with them.
     *
     * The stream needs this as a SET (the events carry a projectId, not a row),
     * and there is no pagination ceiling to fight here — the list itself still
     * pages in SQL.
     */
    findAccessibleProjectIds(userId: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const owned = await db
                    .select({ id: projects.id })
                    .from(projects)
                    .where(eq(projects.ownerId, userId))
                const shared = await db
                    .select({ id: projectCollaborators.projectId })
                    .from(projectCollaborators)
                    .where(eq(projectCollaborators.userId, userId))
                return [...new Set([...owned, ...shared].map((row) => row.id))]
            })
        })
    }

    create(data: ProjectCreateInput) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            // The project and its `project.created` outbox row commit together or not at all.
            const row = yield* database.transaction(
                Effect.gen(function* () {
                    const [created] = yield* database.use((tx) =>
                        tx
                            .insert(projects)
                            .values({
                                id: randomUUID(),
                                name: data.name,
                                description: data.description ?? null,
                                baseDomain: data.baseDomain ?? null,
                                network: data.network ?? null,
                                ownerId: data.ownerId,
                                settings: data.settings ?? null,
                                createdAt: new Date(),
                                updatedAt: new Date(),
                            })
                            .returning()
                    )
                    if (!created) return undefined

                    yield* database.use((tx) =>
                        tx.insert(localEventOutbox).values(
                            outboxRow('project.created', created, {
                                projectId: created.id,
                                ownerId: created.ownerId,
                                name: created.name,
                            })
                        )
                    )

                    // A project without environments cannot be deployed to: the
                    // deploy dialog says "no environments defined" and deployments
                    // get a null environment id. Seed the four built-ins once, with
                    // the same rows a manual create would produce.
                    yield* database.use((tx) =>
                        tx.insert(environments).values(
                            DEFAULT_ENVIRONMENT_SEEDS.map((environment) => ({
                                id: randomUUID(),
                                projectId: created.id,
                                name: environment.name,
                                slug: environment.name,
                                kind: environment.kind,
                                type: environment.type,
                                rules: defaultEnvironmentRules,
                                status: 'pending' as const,
                                isActive: true,
                                createdBy: data.ownerId,
                                createdAt: new Date(),
                                updatedAt: new Date(),
                            }))
                        )
                    )
                    return created
                })
            )
            if (!row)
                return yield* Effect.fail(
                    new ProjectConflict({ reason: 'Failed to create project' })
                )
            return transformProject(row)
        })
    }

    update(id: string, data: ProjectUpdateInput) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            const updates: Partial<typeof projects.$inferInsert> = {
                updatedAt: new Date(),
            }
            if (data.name !== undefined) updates.name = data.name
            if (data.description !== undefined)
                updates.description = data.description
            if (data.baseDomain !== undefined)
                updates.baseDomain = data.baseDomain
            if (data.network !== undefined) updates.network = data.network
            if (data.settings !== undefined) updates.settings = data.settings
            if (data.archivedAt !== undefined) {
                // ponytail: archive state in the `metadata` JSONB (no migration in this
                // batch). Promote to a real `archived_at` column when one lands; the
                // list filter then becomes a plain `is null` on that column.
                const archivedMetadata =
                    data.archivedAt === null
                        ? sql`coalesce(${projects.metadata}, '{}'::jsonb) - 'archivedAt'`
                        : sql`jsonb_set(coalesce(${projects.metadata}, '{}'::jsonb), '{archivedAt}', to_jsonb(${data.archivedAt}::text))`
                updates.metadata =
                    archivedMetadata as unknown as (typeof projects.$inferInsert)['metadata']
            }

            const row = yield* database.transaction(
                Effect.gen(function* () {
                    const [updated] = yield* database.use((tx) =>
                        tx
                            .update(projects)
                            .set(updates)
                            .where(eq(projects.id, id))
                            .returning()
                    )
                    if (!updated) return undefined

                    yield* database.use((tx) =>
                        tx.insert(localEventOutbox).values(
                            outboxRow('project.updated', updated, {
                                projectId: updated.id,
                                ownerId: updated.ownerId,
                            })
                        )
                    )
                    return updated
                })
            )
            return row ? transformProject(row) : null
        })
    }

    delete(id: string) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            yield* database.transaction(
                Effect.gen(function* () {
                    const [existing] = yield* database.use((tx) =>
                        tx
                            .select()
                            .from(projects)
                            .where(eq(projects.id, id))
                            .limit(1)
                    )

                    yield* database.use((tx) =>
                        tx.delete(projects).where(eq(projects.id, id))
                    )

                    if (!existing) return

                    yield* database.use((tx) =>
                        tx.insert(localEventOutbox).values(
                            outboxRow('project.deleted', existing, {
                                projectId: existing.id,
                                ownerId: existing.ownerId,
                            })
                        )
                    )
                })
            )
        })
    }

    // ========================================
    // PROJECT STATISTICS
    // ========================================

    /**
     * Per-project aggregates for a page of projects, in four grouped queries.
     *
     * The count is a property of the project, never of a loaded window: a project
     * with 250 services reports 250 even when the page holds 20 rows. `members`
     * counts the owner too (the owner is on the project row, not a collaborator
     * row), so the team table can size itself from the same payload.
     */
    getProjectStatsMany(ids: readonly string[]) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(
                async (): Promise<Map<string, ProjectStats>> => {
                    const stats = new Map<string, ProjectStats>()
                    for (const id of ids) {
                        stats.set(id, {
                            _count: {
                                services: 0,
                                environments: 0,
                                members: 1,
                            },
                            latestDeployment: null,
                        })
                    }
                    if (ids.length === 0) return stats

                    const [
                        serviceRows,
                        environmentRows,
                        collaboratorRows,
                        latestRows,
                    ] = await Promise.all([
                        db
                            .select({
                                projectId: services.projectId,
                                value: count(),
                            })
                            .from(services)
                            .where(inArray(services.projectId, [...ids]))
                            .groupBy(services.projectId),
                        db
                            .select({
                                projectId: environments.projectId,
                                value: count(),
                            })
                            .from(environments)
                            .where(inArray(environments.projectId, [...ids]))
                            .groupBy(environments.projectId),
                        // Members = collaborators + the owner. The owner is the
                        // project row's `ownerId`, so a stray `owner` collaborator
                        // row (a transfer keeps one) is not counted twice.
                        db
                            .select({
                                projectId: projectCollaborators.projectId,
                                value: count(),
                            })
                            .from(projectCollaborators)
                            .innerJoin(
                                projects,
                                eq(projects.id, projectCollaborators.projectId)
                            )
                            .where(
                                and(
                                    inArray(
                                        projectCollaborators.projectId,
                                        [...ids]
                                    ),
                                    ne(
                                        projectCollaborators.userId,
                                        projects.ownerId
                                    )
                                )
                            )
                            .groupBy(projectCollaborators.projectId),
                        db
                            .selectDistinctOn([services.projectId], {
                                projectId: services.projectId,
                                id: deployments.id,
                                status: deployments.status,
                                createdAt: deployments.createdAt,
                            })
                            .from(deployments)
                            .innerJoin(
                                services,
                                eq(services.id, deployments.serviceId)
                            )
                            .where(inArray(services.projectId, [...ids]))
                            .orderBy(
                                services.projectId,
                                desc(deployments.createdAt)
                            ),
                    ])

                    for (const row of serviceRows) {
                        const entry = stats.get(row.projectId)
                        if (entry) entry._count.services = row.value
                    }
                    for (const row of environmentRows) {
                        const entry = stats.get(row.projectId)
                        if (entry)
                            entry._count.environments = row.value
                    }
                    for (const row of collaboratorRows) {
                        const entry = stats.get(row.projectId)
                        if (entry)
                            entry._count.members = row.value + 1
                    }
                    for (const row of latestRows) {
                        const entry = stats.get(row.projectId)
                        if (entry) {
                            entry.latestDeployment = {
                                id: row.id,
                                status: row.status,
                                createdAt: row.createdAt.toISOString(),
                            }
                        }
                    }
                    return stats
                }
            )
        })
    }

    getProjectStats(id: string) {
        return Effect.map(this.getProjectStatsMany([id]), (stats) => {
            return (
                stats.get(id) ?? {
                    _count: { services: 0, environments: 0, members: 1 },
                    latestDeployment: null,
                }
            )
        })
    }

    // ========================================
    // COLLABORATORS
    // ========================================

    findCollaboratorsByProject(projectId: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const rows = await db
                    .select()
                    .from(projectCollaborators)
                    .where(eq(projectCollaborators.projectId, projectId))
                    .orderBy(asc(projectCollaborators.createdAt))
                return rows.map(transformCollaborator)
            })
        })
    }

    findCollaboratorByUserAndProject(userId: string, projectId: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const [row] = await db
                    .select()
                    .from(projectCollaborators)
                    .where(
                        and(
                            eq(projectCollaborators.projectId, projectId),
                            eq(projectCollaborators.userId, userId)
                        )
                    )
                    .limit(1)
                return row ? transformCollaborator(row) : null
            })
        })
    }

    createCollaborator(data: CollaboratorCreateInput) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            const row = yield* attempt(async () => {
                const [row] = await db
                    .insert(projectCollaborators)
                    .values({
                        id: randomUUID(),
                        projectId: data.projectId,
                        userId: data.userId,
                        role: data.role,
                        permissions: data.permissions ?? null,
                        invitedBy: data.invitedBy,
                        invitedAt: new Date(),
                        acceptedAt: null,
                        createdAt: new Date(),
                        updatedAt: new Date(),
                    })
                    .returning()
                return row
            })
            if (!row)
                return yield* Effect.fail(
                    new ProjectConflict({
                        reason: 'Failed to create collaborator',
                    })
                )
            return transformCollaborator(row)
        })
    }

    updateCollaborator(collaboratorId: string, data: CollaboratorUpdateInput) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const updates: Partial<
                    typeof projectCollaborators.$inferInsert
                > = { updatedAt: new Date() }
                if (data.role !== undefined) updates.role = data.role
                if (data.permissions !== undefined)
                    updates.permissions = data.permissions

                const [row] = await db
                    .update(projectCollaborators)
                    .set(updates)
                    .where(eq(projectCollaborators.id, collaboratorId))
                    .returning()
                return row ? transformCollaborator(row) : null
            })
        })
    }

    deleteCollaboratorByUserAndProject(userId: string, projectId: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            yield* attempt(async () => {
                await db
                    .delete(projectCollaborators)
                    .where(
                        and(
                            eq(projectCollaborators.projectId, projectId),
                            eq(projectCollaborators.userId, userId)
                        )
                    )
            })
        })
    }

    /**
     * Move `ownerId` from one member to another, in one transaction.
     *
     * The two facts move TOGETHER: the project row's `ownerId` and the membership
     * rows. Every member stays VISIBLE: the new owner keeps their collaborator row
     * (promoted to `owner` so the team table agrees with `ownerId`) and the previous
     * owner keeps access as `maintainer` — a hand-over is not an eviction, and
     * dropping the target's row made the owner disappear from the team list
     * (`P1-11`).
     */
    transferOwnership(
        projectId: string,
        fromUserId: string,
        toUserId: string
    ) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            const row = yield* database.transaction(
                Effect.gen(function* () {
                    const [updated] = yield* database.use((tx) =>
                        tx
                            .update(projects)
                            .set({ ownerId: toUserId, updatedAt: new Date() })
                            .where(
                                and(
                                    eq(projects.id, projectId),
                                    eq(projects.ownerId, fromUserId)
                                )
                            )
                            .returning()
                    )
                    // The WHERE carried the old owner: a concurrent transfer loses here
                    // rather than demoting the wrong person.
                    if (!updated) return undefined

                    // Keep the new owner's row and make it agree with `ownerId`: a hand-over
                    // must not render as the target disappearing from the team list.
                    const promoted = yield* database.use((tx) =>
                        tx
                            .update(projectCollaborators)
                            .set({ role: 'owner', updatedAt: new Date() })
                            .where(
                                and(
                                    eq(projectCollaborators.projectId, projectId),
                                    eq(projectCollaborators.userId, toUserId)
                                )
                            )
                            .returning({ id: projectCollaborators.id })
                    )
                    // A legacy project may have no row for the target; insert one so the
                    // owner is always listed (ownership is a row fact, but the team table
                    // reads members).
                    if (promoted.length === 0) {
                        yield* database.use((tx) =>
                            tx.insert(projectCollaborators).values({
                                id: randomUUID(),
                                projectId,
                                userId: toUserId,
                                role: 'owner',
                                permissions: null,
                                invitedBy: fromUserId,
                                invitedAt: new Date(),
                                acceptedAt: new Date(),
                                createdAt: new Date(),
                                updatedAt: new Date(),
                            })
                        )
                    }

                    yield* database.use((tx) =>
                        tx
                            .delete(projectCollaborators)
                            .where(
                                and(
                                    eq(projectCollaborators.projectId, projectId),
                                    eq(projectCollaborators.userId, fromUserId)
                                )
                            )
                    )

                    yield* database.use((tx) =>
                        tx.insert(projectCollaborators).values({
                            id: randomUUID(),
                            projectId,
                            userId: fromUserId,
                            role: 'maintainer',
                            permissions: null,
                            invitedBy: toUserId,
                            invitedAt: new Date(),
                            acceptedAt: new Date(),
                            createdAt: new Date(),
                            updatedAt: new Date(),
                        })
                    )

                    yield* database.use((tx) =>
                        tx.insert(localEventOutbox).values(
                            outboxRow('project.ownerTransferred', updated, {
                                projectId,
                                previousOwnerId: fromUserId,
                                ownerId: toUserId,
                            })
                        )
                    )
                    return updated
                })
            )
            return row ? transformProject(row) : null
        })
    }

    // ========================================
    // ENVIRONMENTS
    // ========================================

    findEnvironmentsByProject(projectId: string, kind?: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const conditions = [eq(environments.projectId, projectId)]
                if (kind) {
                    conditions.push(
                        eq(
                            environments.kind,
                            kind as 'stable' | 'preview' | 'ephemeral'
                        )
                    )
                }
                const rows = await db
                    .select()
                    .from(environments)
                    .where(and(...conditions))
                    .orderBy(desc(environments.createdAt))
                return rows.map(transformEnvironment)
            })
        })
    }

    findEnvironmentById(environmentId: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const [row] = await db
                    .select()
                    .from(environments)
                    .where(eq(environments.id, environmentId))
                    .limit(1)
                return row ? transformEnvironment(row) : null
            })
        })
    }

    countEnabledServicesForEnvironment(environmentId: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const [row] = await db
                    .select({ count: count() })
                    .from(serviceEnvironments)
                    .where(
                        and(
                            eq(
                                serviceEnvironments.environmentId,
                                environmentId
                            ),
                            eq(serviceEnvironments.isEnabled, true)
                        )
                    )
                return row?.count ?? 0
            })
        })
    }

    /** The latest deployment status per enabled service in an environment (for its health). */
    findEnvironmentDeploymentStatuses(environmentId: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const links = await db
                    .select({ serviceId: serviceEnvironments.serviceId })
                    .from(serviceEnvironments)
                    .where(
                        and(
                            eq(
                                serviceEnvironments.environmentId,
                                environmentId
                            ),
                            eq(serviceEnvironments.isEnabled, true)
                        )
                    )
                const serviceIds = links.map((link) => link.serviceId)
                if (serviceIds.length === 0) {
                    return { serviceIds, latestStatusByService: {} }
                }

                const rows = await db
                    .select({
                        serviceId: deployments.serviceId,
                        status: deployments.status,
                    })
                    .from(deployments)
                    .where(
                        and(
                            inArray(deployments.serviceId, serviceIds),
                            eq(deployments.environmentId, environmentId)
                        )
                    )
                    .orderBy(desc(deployments.createdAt))

                const latestStatusByService: Record<string, string> = {}
                for (const row of rows) {
                    if (!(row.serviceId in latestStatusByService)) {
                        latestStatusByService[row.serviceId] = row.status
                    }
                }
                return { serviceIds, latestStatusByService }
            })
        })
    }

    /** Persist the derived environment status (the column is the last-known value). */
    updateEnvironmentStatus(
        environmentId: string,
        status: 'healthy' | 'updating' | 'error' | 'pending' | 'inactive'
    ) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            yield* attempt(async () => {
                await db
                    .update(environments)
                    .set({ status, updatedAt: new Date() })
                    .where(eq(environments.id, environmentId))
            })
        })
    }

    createEnvironment(data: EnvironmentCreateInput) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            const row = yield* attempt(async () => {
                const slug = data.name.toLowerCase().replace(/[^a-z0-9]/g, '-')
                const [row] = await db
                    .insert(environments)
                    .values({
                        id: randomUUID(),
                        projectId: data.projectId,
                        name: data.name,
                        slug,
                        description: data.description ?? null,
                        kind: data.kind,
                        type: data.type ?? 'development',
                        rules: data.rules ?? null,
                        trigger: data.trigger ?? null,
                        status: 'pending',
                        isActive: true,
                        requireApproval: data.requireApproval ?? false,
                        domainConfig: data.domainConfig ?? null,
                        deploymentConfig: data.deploymentConfig ?? null,
                        metadata: data.metadata ?? null,
                        createdBy: data.createdBy,
                        createdAt: new Date(),
                        updatedAt: new Date(),
                    })
                    .returning()
                return row
            })
            if (!row)
                return yield* Effect.fail(
                    new ProjectConflict({
                        reason: 'Failed to create environment',
                    })
                )
            return transformEnvironment(row)
        })
    }

    updateEnvironment(environmentId: string, data: EnvironmentUpdateInput) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const updates: Partial<typeof environments.$inferInsert> = {
                    updatedAt: new Date(),
                }
                if (data.name !== undefined) {
                    updates.name = data.name
                    updates.slug = data.name
                        .toLowerCase()
                        .replace(/[^a-z0-9]/g, '-')
                }
                if (data.kind !== undefined) updates.kind = data.kind
                if (data.rules !== undefined) updates.rules = data.rules
                if (data.trigger !== undefined) updates.trigger = data.trigger
                if (data.type !== undefined) updates.type = data.type
                if (data.isActive !== undefined) updates.isActive = data.isActive
                if (data.requireApproval !== undefined)
                    updates.requireApproval = data.requireApproval
                if (data.description !== undefined)
                    updates.description = data.description
                if (data.domainConfig !== undefined)
                    updates.domainConfig = data.domainConfig
                if (data.deploymentConfig !== undefined)
                    updates.deploymentConfig = data.deploymentConfig
                if (data.metadata !== undefined)
                    updates.metadata = data.metadata

                const [row] = await db
                    .update(environments)
                    .set(updates)
                    .where(eq(environments.id, environmentId))
                    .returning()
                return row ? transformEnvironment(row) : null
            })
        })
    }

    deleteEnvironment(environmentId: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            yield* attempt(async () => {
                await db
                    .delete(environments)
                    .where(eq(environments.id, environmentId))
            })
        })
    }

    // ========================================
    // ENVIRONMENT VARIABLES
    // ========================================

    /** Every stored variable of one environment. Values arrive DECRYPTED by the codec. */
    findEnvironmentVariables(environmentId: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () =>
                db
                    .select()
                    .from(environmentVariables)
                    .where(
                        eq(environmentVariables.environmentId, environmentId)
                    )
                    .orderBy(asc(environmentVariables.key))
            )
        })
    }

    /** One variable, scoped to its environment so a foreign id is a not-found. */
    findEnvironmentVariableById(
        environmentId: string,
        variableId: string
    ) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const [row] = await db
                    .select()
                    .from(environmentVariables)
                    .where(
                        and(
                            eq(environmentVariables.id, variableId),
                            eq(
                                environmentVariables.environmentId,
                                environmentId
                            )
                        )
                    )
                    .limit(1)
                return row ?? null
            })
        })
    }

    findEnvironmentVariableByKey(environmentId: string, key: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const [row] = await db
                    .select({ id: environmentVariables.id })
                    .from(environmentVariables)
                    .where(
                        and(
                            eq(environmentVariables.environmentId, environmentId),
                            eq(environmentVariables.key, key)
                        )
                    )
                    .limit(1)
                return row ?? null
            })
        })
    }

    createEnvironmentVariable(data: EnvironmentVariableCreateInput) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const [row] = await db
                    .insert(environmentVariables)
                    .values({
                        id: randomUUID(),
                        environmentId: data.environmentId,
                        key: data.key,
                        value: data.value,
                        isSecret: data.isSecret,
                        description: data.description ?? null,
                        category: data.category ?? null,
                        createdBy: data.createdBy,
                        createdAt: new Date(),
                        updatedAt: new Date(),
                    })
                    .returning()
                return row ?? null
            })
        })
    }

    updateEnvironmentVariable(
        variableId: string,
        data: EnvironmentVariableUpdateInput
    ) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const updates: Partial<
                    typeof environmentVariables.$inferInsert
                > = { updatedAt: new Date() }
                if (data.key !== undefined) updates.key = data.key
                if (data.value !== undefined) updates.value = data.value
                if (data.isSecret !== undefined)
                    updates.isSecret = data.isSecret
                if (data.description !== undefined)
                    updates.description = data.description
                if (data.category !== undefined)
                    updates.category = data.category

                const [row] = await db
                    .update(environmentVariables)
                    .set(updates)
                    .where(eq(environmentVariables.id, variableId))
                    .returning()
                return row ?? null
            })
        })
    }

    deleteEnvironmentVariable(variableId: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            yield* attempt(async () => {
                await db
                    .delete(environmentVariables)
                    .where(eq(environmentVariables.id, variableId))
            })
        })
    }

    /** The project layer of the resolution order (seeded defaults). */
    findProjectDefaultEnvironmentVariables(projectId: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const [row] = await db
                    .select({ settings: projects.settings })
                    .from(projects)
                    .where(eq(projects.id, projectId))
                    .limit(1)
                return row?.settings?.defaultEnvironmentVariables ?? null
            })
        })
    }

    /** The service layer of the resolution order (the service being deployed). */
    findServiceEnvironmentVariables(serviceId: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const [row] = await db
                    .select({
                        environmentVariables: services.environmentVariables,
                    })
                    .from(services)
                    .where(eq(services.id, serviceId))
                    .limit(1)
                return row?.environmentVariables ?? null
            })
        })
    }

    // ========================================
    // SERVICE × ENVIRONMENT LINKS
    // ========================================

    /** Resolve a service's owning project id (for link ownership checks). */
    findServiceProjectId(serviceId: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const [row] = await db
                    .select({ projectId: services.projectId })
                    .from(services)
                    .where(eq(services.id, serviceId))
                    .limit(1)
                return row?.projectId ?? null
            })
        })
    }

    /** List all service↔environment links for a project (with names). */
    findServiceEnvironmentLinksByProject(projectId: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                return db
                    .select({
                        id: serviceEnvironments.id,
                        serviceId: serviceEnvironments.serviceId,
                        environmentId: serviceEnvironments.environmentId,
                        isEnabled: serviceEnvironments.isEnabled,
                        overrides: serviceEnvironments.overrides,
                        serviceName: services.name,
                        environmentName: environments.name,
                        environmentKind: environments.kind,
                    })
                    .from(serviceEnvironments)
                    .innerJoin(
                        services,
                        eq(services.id, serviceEnvironments.serviceId)
                    )
                    .innerJoin(
                        environments,
                        eq(environments.id, serviceEnvironments.environmentId)
                    )
                    .where(eq(services.projectId, projectId))
                    .orderBy(asc(environments.name), asc(services.name))
            })
        })
    }

    /** Upsert a service↔environment link (enable/disable + overrides). */
    upsertServiceEnvironmentLink(input: {
        serviceId: string
        environmentId: string
        isEnabled: boolean
        overrides?: Record<string, unknown> | null
    }) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            const row = yield* attempt(async () => {
                const [row] = await db
                    .insert(serviceEnvironments)
                    .values({
                        id: randomUUID(),
                        serviceId: input.serviceId,
                        environmentId: input.environmentId,
                        isEnabled: input.isEnabled,
                        overrides: (input.overrides ??
                            null) as (typeof serviceEnvironments.$inferInsert)['overrides'],
                        createdAt: new Date(),
                        updatedAt: new Date(),
                    })
                    .onConflictDoUpdate({
                        target: [
                            serviceEnvironments.serviceId,
                            serviceEnvironments.environmentId,
                        ],
                        set: {
                            isEnabled: input.isEnabled,
                            overrides: input.overrides ?? null,
                            updatedAt: new Date(),
                        },
                    })
                    .returning()
                return row
            })
            if (!row)
                return yield* Effect.fail(
                    new ProjectConflict({
                        reason: 'Failed to upsert service-environment link',
                    })
                )
            return row
        })
    }

    // ========================================
    // VARIABLE TEMPLATES
    // ========================================

    findTemplatesByProject(_projectId: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                // Variable templates are not project-scoped in the DB; return all non-system ones
                // TODO: consider adding projectId to variableTemplates if project-scoped templates needed
                const rows = await db
                    .select()
                    .from(variableTemplates)
                    .orderBy(desc(variableTemplates.updatedAt))
                return rows.map(transformTemplate)
            })
        })
    }

    findTemplateById(templateId: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const [row] = await db
                    .select()
                    .from(variableTemplates)
                    .where(eq(variableTemplates.id, templateId))
                    .limit(1)
                return row ? transformTemplate(row) : null
            })
        })
    }

    createTemplate(data: TemplateCreateInput) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            const row = yield* attempt(async () => {
                const [row] = await db
                    .insert(variableTemplates)
                    .values({
                        id: randomUUID(),
                        name: data.name,
                        description: data.description ?? null,
                        variables: data.variables ?? [],
                        isSystem: false,
                        usageCount: 0,
                        createdBy: data.createdBy,
                        createdAt: new Date(),
                        updatedAt: new Date(),
                    })
                    .returning()
                return row
            })
            if (!row)
                return yield* Effect.fail(
                    new ProjectConflict({
                        reason: 'Failed to create variable template',
                    })
                )
            return transformTemplate(row)
        })
    }

    updateTemplate(templateId: string, data: TemplateUpdateInput) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const updates: Partial<typeof variableTemplates.$inferInsert> =
                    { updatedAt: new Date() }
                if (data.name !== undefined) updates.name = data.name
                if (data.description !== undefined)
                    updates.description = data.description
                if (data.variables !== undefined)
                    updates.variables = data.variables

                const [row] = await db
                    .update(variableTemplates)
                    .set(updates)
                    .where(eq(variableTemplates.id, templateId))
                    .returning()
                return row ? transformTemplate(row) : null
            })
        })
    }

    deleteTemplate(templateId: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            yield* attempt(async () => {
                await db
                    .delete(variableTemplates)
                    .where(eq(variableTemplates.id, templateId))
            })
        })
    }

    // ========================================
    // USER LOOKUP
    // ========================================

    findUserByEmail(email: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const [row] = await db
                    .select()
                    .from(user)
                    .where(eq(user.email, email))
                    .limit(1)
                return row ?? null
            })
        })
    }
}

/** The store's public surface is exactly the implementation's methods. */
export type ProjectStoreShape = ProjectStoreImpl

/** Effect key = NestJS token. */
export class ProjectStore extends Context.Service<
    ProjectStore,
    ProjectStoreShape
>()('project/ProjectStore') {
    /** Resolves the requirements the methods name when the layer is built. */
    static readonly live: ProjectStoreShape = new ProjectStoreImpl()
}
