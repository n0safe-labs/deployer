import { randomUUID } from 'crypto'

import {
    and,
    asc,
    count,
    desc,
    eq,
    gt,
    gte,
    inArray,
    isNull,
    lte,
    ne,
    notInArray,
    or,
    sql,
} from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { projectPlanById } from '@deployer/contracts-entities'
import { resolveNodeId } from '@deployer/env'
import type { ProjectListInput } from '@deployer/project-contracts/modules/project/list'
import { user } from '@deployer/schema/global/identity/auth'
import { platformPlans } from '@deployer/schema/global/platform/app-config'
import {
    projectCollaborators,
    projects,
    services,
} from '@deployer/schema/global/project/deployment'
import {
    environments,
    variableTemplates,
    serviceEnvironments,
} from '@deployer/schema/global/project/environment'
import { projectInvitations } from '@deployer/schema/global/project/invitation'
import { projectTransferOffers } from '@deployer/schema/global/project/transfer-offer'
import { deployments } from '@deployer/schema/global/runtime/deployment'
import { localEventOutbox } from '@deployer/schema/global/runtime/runtime'
import { sealProjectSettingsSecrets } from '@deployer/shared/core/modules/secrets/project-settings-secrets'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'
import {
    buildFilterCondition,
    listBuilder,
    existsIn,
} from '@deployer/shared/core/utils/drizzle-filter/drizzle-filter.utils'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { ProjectDb } from '@project/core/database/project-db'

import { ProjectConflict } from '../domain/project/project.errors'
import { attempt, translateUniqueViolation } from '../project-effects'

import {
    transformCollaborator,
    transformEnvironment,
    transformInvitation,
    transformPlan,
    transformProject,
    transformTemplate,
    transformTransferOffer,
} from './project.repository.mappers'

import type {
    CollaboratorCreateInput,
    CollaboratorUpdateInput,
    EnvironmentCreateInput,
    EnvironmentUpdateInput,
    InvitationCreateInput,
    ProjectCreateInput,
    ProjectStats,
    ProjectUpdateInput,
    TemplateCreateInput,
    TemplateUpdateInput,
    TransferOfferCreateInput,
} from './project.repository.types'

/**
 * URL-safe identifier derived from an environment name (PROJ-050). One
 * definition, used by the create/update write and by the uniqueness check, so
 * the value that is stored is the value that was checked.
 */
export function environmentSlug(name: string): string {
    return name.toLowerCase().replace(/[^a-z0-9]/g, '-')
}

function buildDomainEventEnvelope(input: {
    aggregateType: string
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

/**
 * Live projects only: the archive stamp (`metadata.archivedAt`) is absent.
 * This is the DEFAULT list condition — a bare list never shows an archived
 * project; `archived: true` in the filter is the explicit opt-in.
 */
export const LIVE_PROJECTS_CONDITION = sql`${projects.metadata}->>'archivedAt' IS NULL`

/**
 * The `archived` list filter (`eq` on a boolean): `false` asks for live
 * projects, `true` for archived ones. Reads the JSONB stamp, not a column.
 */
export function archivedFilterResolver({ value }: { value: boolean }) {
    return value
        ? sql`${projects.metadata}->>'archivedAt' IS NOT NULL`
        : LIVE_PROJECTS_CONDITION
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
                const sort = input.sortBy ?? 'createdAt'
                const direction = input.sortDirection ?? 'desc'
                const limit = input.limit
                const offset = input.offset

                // The tenant condition is unconditional: a page can never mix
                // organizations, whichever filter the caller sent.
                const result = await listBuilder(input.filter)
                    .where(
                        and(
                            eq(
                                projects.organizationId,
                                currentOrganizationId()
                            ),
                            // Default exclusion: with no explicit `archived`
                            // filter a list shows live projects only. When the
                            // filter IS present the resolver below decides.
                            input.filter?.archived
                                ? undefined
                                : LIVE_PROJECTS_CONDITION,
                            buildFilterCondition(input.filter, {
                                id: projects.id,
                                name: projects.name,
                                ownerId: projects.ownerId,
                                archived: archivedFilterResolver,
                                memberId: ({ value }) =>
                                    or(
                                        eq(projects.ownerId, value),
                                        existsIn(
                                            db,
                                            projectCollaborators,
                                            and(
                                                eq(
                                                    projectCollaborators.projectId,
                                                    projects.id
                                                ),
                                                eq(
                                                    projectCollaborators.userId,
                                                    value
                                                )
                                            )
                                        )
                                    ),
                            })
                        )
                    )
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
                    .where(
                        and(
                            eq(projects.id, id),
                            eq(projects.organizationId, currentOrganizationId())
                        )
                    )
                    .limit(1)
                return row ? transformProject(row) : null
            })
        })
    }

    /**
     * The plan row for an id. A plan is a capacity record, not a secret; every
     * caller that gates on it reads the same row.
     */
    findPlanById(planId: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const [row] = await db
                    .select()
                    .from(platformPlans)
                    .where(eq(platformPlans.id, planId))
                    .limit(1)
                return row ? transformPlan(row) : null
            })
        })
    }

    /** The plan a project currently points at. */
    findPlanForProject(projectId: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const [row] = await db
                    .select({ plan: platformPlans })
                    .from(projects)
                    .innerJoin(
                        platformPlans,
                        eq(platformPlans.id, projects.planId)
                    )
                    .where(
                        and(
                            eq(projects.id, projectId),
                            eq(projects.organizationId, currentOrganizationId())
                        )
                    )
                    .limit(1)
                return row ? transformPlan(row.plan) : null
            })
        })
    }

    /** The plan of the owner's newest project; null when the owner has none. */
    findOwnerPlanId(ownerId: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const [row] = await db
                    .select({ planId: projects.planId })
                    .from(projects)
                    .where(
                        and(
                            eq(projects.ownerId, ownerId),
                            eq(
                                projects.organizationId,
                                currentOrganizationId()
                            ),
                            // Plan inheritance on create reads LIVE projects:
                            // an archived newest project must not set the plan.
                            LIVE_PROJECTS_CONDITION
                        )
                    )
                    .orderBy(desc(projects.createdAt))
                    .limit(1)
                return row?.planId ?? null
            })
        })
    }

    /** Live (not archived) projects an owner holds; the plan's `projects` cap. */
    countOwnedLiveProjects(ownerId: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const [row] = await db
                    .select({ value: count() })
                    .from(projects)
                    .where(
                        and(
                            eq(projects.ownerId, ownerId),
                            eq(
                                projects.organizationId,
                                currentOrganizationId()
                            ),
                            sql`${projects.metadata}->>'archivedAt' is null`
                        )
                    )
                return row?.value ?? 0
            })
        })
    }

    /** Collaborator rows on a project, excluding the owner's own legacy row. */
    countCollaborators(projectId: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const [row] = await db
                    .select({ value: count() })
                    .from(projectCollaborators)
                    .innerJoin(
                        projects,
                        eq(projects.id, projectCollaborators.projectId)
                    )
                    .where(
                        and(
                            eq(projectCollaborators.projectId, projectId),
                            ne(projectCollaborators.userId, projects.ownerId)
                        )
                    )
                return row?.value ?? 0
            })
        })
    }

    /** Move a project onto another plan. `update` emits the outbox event. */
    setPlan(projectId: string, planId: string) {
        return this.update(projectId, { planId })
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
                    .where(
                        and(
                            eq(projects.ownerId, userId),
                            eq(projects.organizationId, currentOrganizationId())
                            // NOT a list: this is the authorization set for
                            // streams, so an archived project the caller can
                            // still read stays in it. Hiding it here silenced
                            // the activity stream of an archived project.
                        )
                    )
                const shared = await db
                    .select({ id: projectCollaborators.projectId })
                    .from(projectCollaborators)
                    .innerJoin(
                        projects,
                        eq(projects.id, projectCollaborators.projectId)
                    )
                    .where(
                        and(
                            eq(projectCollaborators.userId, userId),
                            eq(projects.organizationId, currentOrganizationId())
                        )
                    )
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
                                organizationId: currentOrganizationId(),
                                name: data.name,
                                description: data.description ?? null,
                                baseDomain: data.baseDomain ?? null,
                                network: data.network ?? null,
                                ownerId: data.ownerId,
                                planId: data.planId,
                                // PROJ-022: the two secrets in settings are sealed at this seam.
                                settings:
                                    sealProjectSettingsSecrets(
                                        data.settings ?? null
                                    ) ?? null,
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
            if (data.planId !== undefined) updates.planId = data.planId
            if (data.settings !== undefined)
                updates.settings = sealProjectSettingsSecrets(data.settings)
            // The `deployer.yaml` lock lives here (JSONB, no migration). The
            // generic project update never sets it from a request body; only
            // `ProjectService.setManifestLock` does.
            if (data.metadata !== undefined) updates.metadata = data.metadata
            if (data.archivedAt !== undefined) {
                // ponytail: archive state in the `metadata` JSONB (no migration).
                // Promote to a real `archived_at` column when one lands.
                let archivedMetadata: unknown
                if (data.metadata !== undefined) {
                    const base = {
                        ...(data.metadata as Record<string, unknown>),
                    }
                    if (data.archivedAt === null) delete base.archivedAt
                    else base.archivedAt = data.archivedAt
                    archivedMetadata = base
                } else {
                    archivedMetadata =
                        data.archivedAt === null
                            ? sql`coalesce(${projects.metadata}, '{}'::jsonb) - 'archivedAt'`
                            : sql`jsonb_set(coalesce(${projects.metadata}, '{}'::jsonb), '{archivedAt}', to_jsonb(${data.archivedAt}::text))`
                }
                updates.metadata =
                    archivedMetadata as (typeof projects.$inferInsert)['metadata']
            }

            const row = yield* database.transaction(
                Effect.gen(function* () {
                    const [updated] = yield* database.use((tx) =>
                        tx
                            .update(projects)
                            .set(updates)
                            .where(
                                and(
                                    eq(projects.id, id),
                                    eq(
                                        projects.organizationId,
                                        currentOrganizationId()
                                    )
                                )
                            )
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

    /**
     * Merge a settings patch into the row, in ONE statement.
     *
     * The config updaters used to read `project.settings`, spread their patch over that copy and
     * write the WHOLE object back: two concurrent edits of different settings each wrote a
     * snapshot that did not contain the other's key, so one silently vanished. `||` is JSONB's
     * shallow merge and runs on the stored value, so the database applies both patches.
     */
    patchSettings(
        id: string,
        settings: object,
        columns: {
            name?: string
            description?: string | null
            baseDomain?: string | null
        } = {}
    ) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            const [row] = yield* database.use((tx) =>
                tx
                    .update(projects)
                    .set({
                        ...(columns.name === undefined
                            ? {}
                            : { name: columns.name }),
                        ...(columns.description === undefined
                            ? {}
                            : { description: columns.description }),
                        ...(columns.baseDomain === undefined
                            ? {}
                            : { baseDomain: columns.baseDomain }),
                        settings: sql`coalesce(${projects.settings}, '{}'::jsonb) || ${JSON.stringify(
                            sealProjectSettingsSecrets(settings)
                        )}::jsonb`,
                        updatedAt: new Date(),
                    })
                    .where(
                        and(
                            eq(projects.id, id),
                            eq(projects.organizationId, currentOrganizationId())
                        )
                    )
                    .returning()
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
                            .where(
                                and(
                                    eq(projects.id, id),
                                    eq(
                                        projects.organizationId,
                                        currentOrganizationId()
                                    )
                                )
                            )
                            .limit(1)
                    )

                    yield* database.use((tx) =>
                        tx
                            .delete(projects)
                            .where(
                                and(
                                    eq(projects.id, id),
                                    eq(
                                        projects.organizationId,
                                        currentOrganizationId()
                                    )
                                )
                            )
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
     * How many services a project owns. Deleting the project would cascade them,
     * so the contract refuses the delete while this is non-zero.
     */
    countServices(projectId: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const [row] = await db
                    .select({ count: count() })
                    .from(services)
                    .where(
                        and(
                            eq(services.projectId, projectId),
                            eq(services.organizationId, currentOrganizationId())
                        )
                    )
                return row?.count ?? 0
            })
        })
    }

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
                            plan: projectPlanById('free'),
                            usage: {
                                deploymentsThisMonth: 0,
                                liveDeployments: 0,
                            },
                        })
                    }
                    if (ids.length === 0) return stats

                    const now = new Date()
                    const monthStart = new Date(
                        Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)
                    )

                    const [
                        serviceRows,
                        environmentRows,
                        collaboratorRows,
                        latestRows,
                        planRows,
                        monthlyDeploymentRows,
                        liveDeploymentRows,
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
                        // project row's `ownerId`, so an owner collaborator row
                        // (a transfer keeps one) is not counted twice.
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
                                    inArray(projectCollaborators.projectId, [
                                        ...ids,
                                    ]),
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
                        db
                            .select({
                                projectId: projects.id,
                                plan: platformPlans,
                            })
                            .from(projects)
                            .innerJoin(
                                platformPlans,
                                eq(platformPlans.id, projects.planId)
                            )
                            .where(inArray(projects.id, [...ids])),
                        db
                            .select({
                                projectId: services.projectId,
                                value: count(),
                            })
                            .from(deployments)
                            .innerJoin(
                                services,
                                eq(services.id, deployments.serviceId)
                            )
                            .where(
                                and(
                                    inArray(services.projectId, [...ids]),
                                    gte(deployments.createdAt, monthStart)
                                )
                            )
                            .groupBy(services.projectId),
                        db
                            .select({
                                projectId: services.projectId,
                                value: count(),
                            })
                            .from(deployments)
                            .innerJoin(
                                services,
                                eq(services.id, deployments.serviceId)
                            )
                            .where(
                                and(
                                    inArray(services.projectId, [...ids]),
                                    notInArray(deployments.status, [
                                        'success',
                                        'failed',
                                        'cancelled',
                                    ])
                                )
                            )
                            .groupBy(services.projectId),
                    ])

                    for (const row of serviceRows) {
                        const entry = stats.get(row.projectId)
                        if (entry) entry._count.services = row.value
                    }
                    for (const row of environmentRows) {
                        const entry = stats.get(row.projectId)
                        if (entry) entry._count.environments = row.value
                    }
                    for (const row of collaboratorRows) {
                        const entry = stats.get(row.projectId)
                        if (entry) entry._count.members = row.value + 1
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
                    for (const row of planRows) {
                        const entry = stats.get(row.projectId)
                        if (entry) entry.plan = transformPlan(row.plan)
                    }
                    for (const row of monthlyDeploymentRows) {
                        const entry = stats.get(row.projectId)
                        if (entry) entry.usage.deploymentsThisMonth = row.value
                    }
                    for (const row of liveDeploymentRows) {
                        const entry = stats.get(row.projectId)
                        if (entry) entry.usage.liveDeployments = row.value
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
                    plan: projectPlanById('free'),
                    usage: {
                        deploymentsThisMonth: 0,
                        liveDeployments: 0,
                    },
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

    /**
     * Insert a membership, refusing a duplicate or a full project.
     *
     * ── WHY THIS IS ONE TRANSACTION ──────────────────────────────────────────
     * Counting before inserting is a check-then-act race: two invites both read
     * `limit - 1` and both insert, so the ceiling is exceeded. Locking the project
     * row (`FOR UPDATE`) inside the transaction makes the count and the insert a
     * single serialised decision per project; the unique index still decides a
     * duplicate, and `onConflictDoNothing` keeps that refusal local to this
     * statement instead of surfacing as a driver error.
     */
    createCollaborator(data: CollaboratorCreateInput, limit: number) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            return yield* database.transaction(
                Effect.gen(function* () {
                    const [project] = yield* database.use((tx) =>
                        tx
                            .select({ id: projects.id })
                            .from(projects)
                            .where(
                                and(
                                    eq(projects.id, data.projectId),
                                    eq(
                                        projects.organizationId,
                                        currentOrganizationId()
                                    )
                                )
                            )
                            .for('update')
                    )
                    if (!project) {
                        return {
                            ok: false as const,
                            reason: 'missing' as const,
                        }
                    }

                    const existing = yield* database.use((tx) =>
                        tx
                            .select({ id: projectCollaborators.id })
                            .from(projectCollaborators)
                            .where(
                                and(
                                    eq(
                                        projectCollaborators.projectId,
                                        data.projectId
                                    ),
                                    eq(projectCollaborators.userId, data.userId)
                                )
                            )
                            .limit(1)
                    )
                    if (existing.length > 0) {
                        return {
                            ok: false as const,
                            reason: 'duplicate' as const,
                        }
                    }

                    const [total] = yield* database.use((tx) =>
                        tx
                            .select({ value: count() })
                            .from(projectCollaborators)
                            .where(
                                eq(
                                    projectCollaborators.projectId,
                                    data.projectId
                                )
                            )
                    )
                    if ((total?.value ?? 0) >= limit) {
                        return { ok: false as const, reason: 'limit' as const }
                    }

                    const [row] = yield* database.use((tx) =>
                        tx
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
                            .onConflictDoNothing({
                                target: [
                                    projectCollaborators.projectId,
                                    projectCollaborators.userId,
                                ],
                            })
                            .returning()
                    )
                    if (!row) {
                        return {
                            ok: false as const,
                            reason: 'duplicate' as const,
                        }
                    }
                    return {
                        ok: true as const,
                        collaborator: transformCollaborator(row),
                    }
                })
            )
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
     * rows. Nobody is left without a role — the new owner's row is promoted to
     * `owner` (so the team table agrees with `ownerId`), and the previous owner
     * keeps access as `maintainer`: a hand-over is not an eviction, and deleting
     * their row made them disappear from the team list (`P1-11`).
     */
    transferOwnership(projectId: string, fromUserId: string, toUserId: string) {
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
                                    eq(projects.ownerId, fromUserId),
                                    eq(
                                        projects.organizationId,
                                        currentOrganizationId()
                                    )
                                )
                            )
                            .returning()
                    )
                    // The WHERE carried the old owner: a concurrent transfer loses
                    // here instead of demoting the wrong person.
                    if (!updated) return null

                    // The previous owner becomes a maintainer. Delete anything
                    // they already had first: the table holds at most one row per
                    // (project, user), whatever role that row carried.
                    yield* database.use((tx) =>
                        tx
                            .delete(projectCollaborators)
                            .where(
                                and(
                                    eq(
                                        projectCollaborators.projectId,
                                        projectId
                                    ),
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

                    const promoted = yield* database.use((tx) =>
                        tx
                            .update(projectCollaborators)
                            .set({ role: 'owner', updatedAt: new Date() })
                            .where(
                                and(
                                    eq(
                                        projectCollaborators.projectId,
                                        projectId
                                    ),
                                    eq(projectCollaborators.userId, toUserId)
                                )
                            )
                            .returning({ id: projectCollaborators.id })
                    )
                    // A legacy project may have no row for the target; insert one
                    // so the owner is always listed (ownership is a project-row
                    // fact, but the team table reads members).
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
    // COPY-LINK INVITATIONS
    // ========================================

    /**
     * Persist a minted invitation. Only `tokenHash` is stored — the raw
     * token exists solely in the mint response. A lost race against the
     * one-pending-per-(project, email) index is the service's
     * already-pending conflict, reworded here.
     */
    createInvitation(data: InvitationCreateInput) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            // An EXPIRED pending row still occupies the partial unique index
            // (`accepted_at`/`revoked_at` are null). Mark it revoked first, or
            // the same address could never be invited again after a lapsed link.
            yield* database.use((tx) =>
                tx
                    .update(projectInvitations)
                    .set({ revokedAt: new Date(), revokedBy: data.invitedBy })
                    .where(
                        and(
                            eq(projectInvitations.projectId, data.projectId),
                            eq(projectInvitations.email, data.email),
                            isNull(projectInvitations.acceptedAt),
                            isNull(projectInvitations.revokedAt),
                            lte(projectInvitations.expiresAt, new Date())
                        )
                    )
            )
            const inserted = yield* translateUniqueViolation(
                database.use((tx) =>
                    tx
                        .insert(projectInvitations)
                        .values({
                            id: randomUUID(),
                            projectId: data.projectId,
                            email: data.email,
                            role: data.role,
                            permissions: data.permissions ?? null,
                            tokenHash: data.tokenHash,
                            invitedBy: data.invitedBy,
                            expiresAt: data.expiresAt,
                        })
                        .returning()
                )
            ).pipe(
                Effect.catchIf(
                    (error): error is ProjectConflict =>
                        error instanceof ProjectConflict,
                    () =>
                        Effect.fail(
                            new ProjectConflict({
                                reason: 'An invitation for this email is already pending for this project',
                            })
                        )
                )
            )
            const [row] = inserted
            if (!row)
                return yield* Effect.fail(
                    new ProjectConflict({
                        reason: 'Failed to create invitation',
                    })
                )
            return transformInvitation(row)
        })
    }

    /** Pending, unexpired invitations of a project (the list surface). */
    findInvitationsByProject(projectId: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const rows = await db
                    .select()
                    .from(projectInvitations)
                    .where(
                        and(
                            eq(projectInvitations.projectId, projectId),
                            isNull(projectInvitations.acceptedAt),
                            isNull(projectInvitations.revokedAt),
                            gt(projectInvitations.expiresAt, new Date())
                        )
                    )
                    .orderBy(desc(projectInvitations.createdAt))
                return rows.map(transformInvitation)
            })
        })
    }

    findInvitationById(projectId: string, invitationId: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const [row] = await db
                    .select()
                    .from(projectInvitations)
                    .where(
                        and(
                            eq(projectInvitations.id, invitationId),
                            eq(projectInvitations.projectId, projectId)
                        )
                    )
                    .limit(1)
                return row ? transformInvitation(row) : null
            })
        })
    }

    /** The invitation a raw token resolves to (by its SHA-256 hash), or null. */
    findInvitationByTokenHash(tokenHash: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const [row] = await db
                    .select()
                    .from(projectInvitations)
                    .where(eq(projectInvitations.tokenHash, tokenHash))
                    .limit(1)
                return row ? transformInvitation(row) : null
            })
        })
    }

    /** The live pending invitation for an email on a project, if one exists. */
    findPendingInvitationByEmail(projectId: string, email: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const [row] = await db
                    .select()
                    .from(projectInvitations)
                    .where(
                        and(
                            eq(projectInvitations.projectId, projectId),
                            eq(projectInvitations.email, email),
                            isNull(projectInvitations.acceptedAt),
                            isNull(projectInvitations.revokedAt),
                            gt(projectInvitations.expiresAt, new Date())
                        )
                    )
                    .limit(1)
                return row ? transformInvitation(row) : null
            })
        })
    }

    /** Pending, unexpired invitations — each holds a seat against the plan cap. */
    countPendingInvitations(projectId: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const [row] = await db
                    .select({ value: count() })
                    .from(projectInvitations)
                    .where(
                        and(
                            eq(projectInvitations.projectId, projectId),
                            isNull(projectInvitations.acceptedAt),
                            isNull(projectInvitations.revokedAt),
                            gt(projectInvitations.expiresAt, new Date())
                        )
                    )
                return row?.value ?? 0
            })
        })
    }

    /** Revoke a still-pending invitation; the token stops resolving at once. */
    revokeInvitation(invitationId: string, revokedBy: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const [row] = await db
                    .update(projectInvitations)
                    .set({ revokedAt: new Date(), revokedBy })
                    .where(
                        and(
                            eq(projectInvitations.id, invitationId),
                            isNull(projectInvitations.acceptedAt),
                            isNull(projectInvitations.revokedAt)
                        )
                    )
                    .returning()
                return row ? transformInvitation(row) : null
            })
        })
    }

    /** Stamp acceptance without touching membership (the project owner's own accept). */
    markInvitationAccepted(invitationId: string, userId: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const [row] = await db
                    .update(projectInvitations)
                    .set({ acceptedAt: new Date(), acceptedBy: userId })
                    .where(
                        and(
                            eq(projectInvitations.id, invitationId),
                            isNull(projectInvitations.acceptedAt),
                            isNull(projectInvitations.revokedAt)
                        )
                    )
                    .returning()
                return row ? transformInvitation(row) : null
            })
        })
    }

    /**
     * Redeem an invitation in one transaction: lock the project row, re-check
     * the invitation is still pending, recount seats (collaborators plus the
     * OTHER pending invitations — this one converts, it does not add), insert
     * the membership and stamp acceptance together. A caller who is already a
     * collaborator simply has the invitation stamped.
     */
    acceptInvitation(input: {
        invitationId: string
        userId: string
        seatLimit: number
    }) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            return yield* database.transaction(
                Effect.gen(function* () {
                    const [found] = yield* database.use((tx) =>
                        tx
                            .select()
                            .from(projectInvitations)
                            .where(
                                eq(projectInvitations.id, input.invitationId)
                            )
                            .limit(1)
                    )
                    if (!found) {
                        return {
                            ok: false as const,
                            reason: 'missing' as const,
                            projectId: null,
                        }
                    }
                    const [project] = yield* database.use((tx) =>
                        tx
                            .select()
                            .from(projects)
                            .where(eq(projects.id, found.projectId))
                            .for('update')
                    )
                    if (!project) {
                        return {
                            ok: false as const,
                            reason: 'missing' as const,
                            projectId: found.projectId,
                        }
                    }
                    const [locked] = yield* database.use((tx) =>
                        tx
                            .select()
                            .from(projectInvitations)
                            .where(
                                eq(projectInvitations.id, input.invitationId)
                            )
                            .for('update')
                            .limit(1)
                    )
                    const invitation = locked ?? found
                    const now = new Date()
                    if (invitation.acceptedAt) {
                        return {
                            ok: false as const,
                            reason: 'accepted' as const,
                            projectId: invitation.projectId,
                        }
                    }
                    if (invitation.revokedAt) {
                        return {
                            ok: false as const,
                            reason: 'revoked' as const,
                            projectId: invitation.projectId,
                        }
                    }
                    if (invitation.expiresAt.getTime() <= now.getTime()) {
                        return {
                            ok: false as const,
                            reason: 'expired' as const,
                            projectId: invitation.projectId,
                        }
                    }
                    if (project.metadata?.archivedAt) {
                        return {
                            ok: false as const,
                            reason: 'archived' as const,
                            projectId: invitation.projectId,
                        }
                    }

                    const [existing] = yield* database.use((tx) =>
                        tx
                            .select()
                            .from(projectCollaborators)
                            .where(
                                and(
                                    eq(
                                        projectCollaborators.projectId,
                                        invitation.projectId
                                    ),
                                    eq(
                                        projectCollaborators.userId,
                                        input.userId
                                    )
                                )
                            )
                            .limit(1)
                    )
                    if (existing) {
                        yield* database.use((tx) =>
                            tx
                                .update(projectInvitations)
                                .set({
                                    acceptedAt: now,
                                    acceptedBy: input.userId,
                                })
                                .where(eq(projectInvitations.id, invitation.id))
                        )
                        return {
                            ok: true as const,
                            collaborator: transformCollaborator(existing),
                        }
                    }

                    const [collaborators] = yield* database.use((tx) =>
                        tx
                            .select({ value: count() })
                            .from(projectCollaborators)
                            .where(
                                and(
                                    eq(
                                        projectCollaborators.projectId,
                                        invitation.projectId
                                    ),
                                    ne(
                                        projectCollaborators.userId,
                                        project.ownerId
                                    )
                                )
                            )
                    )
                    const [pending] = yield* database.use((tx) =>
                        tx
                            .select({ value: count() })
                            .from(projectInvitations)
                            .where(
                                and(
                                    eq(
                                        projectInvitations.projectId,
                                        invitation.projectId
                                    ),
                                    ne(projectInvitations.id, invitation.id),
                                    isNull(projectInvitations.acceptedAt),
                                    isNull(projectInvitations.revokedAt),
                                    gt(projectInvitations.expiresAt, now)
                                )
                            )
                    )
                    if (
                        (collaborators?.value ?? 0) + (pending?.value ?? 0) >=
                        input.seatLimit
                    ) {
                        return {
                            ok: false as const,
                            reason: 'limit' as const,
                            projectId: invitation.projectId,
                        }
                    }

                    const [row] = yield* database.use((tx) =>
                        tx
                            .insert(projectCollaborators)
                            .values({
                                id: randomUUID(),
                                projectId: invitation.projectId,
                                userId: input.userId,
                                role: invitation.role,
                                permissions: invitation.permissions,
                                invitedBy: invitation.invitedBy,
                                invitedAt: now,
                                acceptedAt: now,
                                createdAt: now,
                                updatedAt: now,
                            })
                            .onConflictDoNothing({
                                target: [
                                    projectCollaborators.projectId,
                                    projectCollaborators.userId,
                                ],
                            })
                            .returning()
                    )
                    if (!row) {
                        return {
                            ok: false as const,
                            reason: 'duplicate' as const,
                            projectId: invitation.projectId,
                        }
                    }
                    yield* database.use((tx) =>
                        tx
                            .update(projectInvitations)
                            .set({
                                acceptedAt: now,
                                acceptedBy: input.userId,
                            })
                            .where(eq(projectInvitations.id, invitation.id))
                    )
                    return {
                        ok: true as const,
                        collaborator: transformCollaborator(row),
                    }
                })
            )
        })
    }

    // ========================================
    // OWNERSHIP TRANSFER OFFERS
    // ========================================

    /**
     * Persist a proposed hand-over with its preview frozen. The partial
     * unique index allows one pending offer per project, so a lost race is
     * the service's `TRANSFER_PENDING` conflict, reworded here.
     */
    createTransferOffer(data: TransferOfferCreateInput) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            const inserted = yield* translateUniqueViolation(
                database.use((tx) =>
                    tx
                        .insert(projectTransferOffers)
                        .values({
                            id: randomUUID(),
                            projectId: data.projectId,
                            fromUserId: data.fromUserId,
                            toUserId: data.toUserId,
                            status: 'pending',
                            preview: data.preview,
                            expiresAt: data.expiresAt,
                        })
                        .returning()
                )
            ).pipe(
                Effect.catchIf(
                    (error): error is ProjectConflict =>
                        error instanceof ProjectConflict,
                    () =>
                        Effect.fail(
                            new ProjectConflict({
                                reason: 'TRANSFER_PENDING: an ownership transfer is already pending for this project.',
                            })
                        )
                )
            )
            const [row] = inserted
            if (!row)
                return yield* Effect.fail(
                    new ProjectConflict({
                        reason: 'Failed to create transfer offer',
                    })
                )
            return transformTransferOffer(row)
        })
    }

    /** The project's pending offer row (expiry is the caller's to resolve). */
    findPendingTransferOfferByProject(projectId: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const [row] = await db
                    .select()
                    .from(projectTransferOffers)
                    .where(
                        and(
                            eq(projectTransferOffers.projectId, projectId),
                            eq(projectTransferOffers.status, 'pending')
                        )
                    )
                    .orderBy(desc(projectTransferOffers.createdAt))
                    .limit(1)
                return row ? transformTransferOffer(row) : null
            })
        })
    }

    findTransferOfferById(transferId: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const [row] = await db
                    .select()
                    .from(projectTransferOffers)
                    .where(eq(projectTransferOffers.id, transferId))
                    .limit(1)
                return row ? transformTransferOffer(row) : null
            })
        })
    }

    /** Resolve a still-pending offer (accepted is stamped by the accept transaction). */
    resolveTransferOffer(
        transferId: string,
        status: 'declined' | 'cancelled' | 'expired',
        resolvedBy: string
    ) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const [row] = await db
                    .update(projectTransferOffers)
                    .set({
                        status,
                        resolvedAt: new Date(),
                        resolvedBy,
                    })
                    .where(
                        and(
                            eq(projectTransferOffers.id, transferId),
                            eq(projectTransferOffers.status, 'pending')
                        )
                    )
                    .returning()
                return row ? transformTransferOffer(row) : null
            })
        })
    }

    /**
     * Accept a transfer offer in one transaction: lock the project and the
     * offer, re-prove every preview condition (target, pending, unexpired,
     * owner unchanged, not archived, target still at maintainer rank), then
     * move `ownerId` and both membership rows and stamp the offer accepted.
     * An expired offer is lazily resolved to `expired` in the same lock.
     */
    acceptTransferOffer(transferId: string, requesterId: string) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            return yield* database.transaction(
                Effect.gen(function* () {
                    const [found] = yield* database.use((tx) =>
                        tx
                            .select()
                            .from(projectTransferOffers)
                            .where(eq(projectTransferOffers.id, transferId))
                            .limit(1)
                    )
                    if (!found) {
                        return {
                            ok: false as const,
                            reason: 'missing' as const,
                            projectId: null,
                        }
                    }
                    const [project] = yield* database.use((tx) =>
                        tx
                            .select()
                            .from(projects)
                            .where(eq(projects.id, found.projectId))
                            .for('update')
                    )
                    if (!project) {
                        return {
                            ok: false as const,
                            reason: 'missing' as const,
                            projectId: found.projectId,
                        }
                    }
                    const [locked] = yield* database.use((tx) =>
                        tx
                            .select()
                            .from(projectTransferOffers)
                            .where(eq(projectTransferOffers.id, transferId))
                            .for('update')
                            .limit(1)
                    )
                    const offer = locked ?? found
                    const now = new Date()
                    if (requesterId !== offer.toUserId) {
                        return {
                            ok: false as const,
                            reason: 'not_target' as const,
                            projectId: offer.projectId,
                        }
                    }
                    if (offer.status !== 'pending') {
                        return {
                            ok: false as const,
                            reason: 'not_pending' as const,
                            projectId: offer.projectId,
                        }
                    }
                    if (offer.expiresAt.getTime() <= now.getTime()) {
                        yield* database.use((tx) =>
                            tx
                                .update(projectTransferOffers)
                                .set({
                                    status: 'expired',
                                    resolvedAt: now,
                                    resolvedBy: requesterId,
                                })
                                .where(eq(projectTransferOffers.id, offer.id))
                        )
                        return {
                            ok: false as const,
                            reason: 'expired' as const,
                            projectId: offer.projectId,
                        }
                    }
                    if (project.ownerId !== offer.fromUserId) {
                        return {
                            ok: false as const,
                            reason: 'owner_changed' as const,
                            projectId: offer.projectId,
                        }
                    }
                    if (project.metadata?.archivedAt) {
                        return {
                            ok: false as const,
                            reason: 'archived' as const,
                            projectId: offer.projectId,
                        }
                    }
                    const [target] = yield* database.use((tx) =>
                        tx
                            .select()
                            .from(projectCollaborators)
                            .where(
                                and(
                                    eq(
                                        projectCollaborators.projectId,
                                        offer.projectId
                                    ),
                                    eq(
                                        projectCollaborators.userId,
                                        offer.toUserId
                                    )
                                )
                            )
                            .limit(1)
                    )
                    // Legacy spellings rank with their canonical successors.
                    const rankOf = (role: string): number =>
                        (
                            ({
                                member: 1,
                                viewer: 1,
                                deployer: 2,
                                developer: 2,
                                maintainer: 3,
                                admin: 3,
                                owner: 4,
                            }) as Record<string, number>
                        )[role] ?? 0
                    if (!target || rankOf(target.role) < rankOf('maintainer')) {
                        return {
                            ok: false as const,
                            reason: 'target_role_too_low' as const,
                            projectId: offer.projectId,
                        }
                    }

                    const [updated] = yield* database.use((tx) =>
                        tx
                            .update(projects)
                            .set({
                                ownerId: offer.toUserId,
                                updatedAt: now,
                            })
                            .where(
                                and(
                                    eq(projects.id, offer.projectId),
                                    eq(projects.ownerId, offer.fromUserId),
                                    eq(
                                        projects.organizationId,
                                        currentOrganizationId()
                                    )
                                )
                            )
                            .returning()
                    )
                    if (!updated) {
                        return {
                            ok: false as const,
                            reason: 'owner_changed' as const,
                            projectId: offer.projectId,
                        }
                    }

                    // Previous owner becomes `maintainer` (a hand-over is not
                    // an eviction); the target's row becomes `owner`.
                    yield* database.use((tx) =>
                        tx
                            .delete(projectCollaborators)
                            .where(
                                and(
                                    eq(
                                        projectCollaborators.projectId,
                                        offer.projectId
                                    ),
                                    eq(
                                        projectCollaborators.userId,
                                        offer.fromUserId
                                    )
                                )
                            )
                    )
                    yield* database.use((tx) =>
                        tx.insert(projectCollaborators).values({
                            id: randomUUID(),
                            projectId: offer.projectId,
                            userId: offer.fromUserId,
                            role: 'maintainer',
                            permissions: null,
                            invitedBy: offer.toUserId,
                            invitedAt: now,
                            acceptedAt: now,
                            createdAt: now,
                            updatedAt: now,
                        })
                    )
                    const promoted = yield* database.use((tx) =>
                        tx
                            .update(projectCollaborators)
                            .set({ role: 'owner', updatedAt: now })
                            .where(
                                and(
                                    eq(
                                        projectCollaborators.projectId,
                                        offer.projectId
                                    ),
                                    eq(
                                        projectCollaborators.userId,
                                        offer.toUserId
                                    )
                                )
                            )
                            .returning({ id: projectCollaborators.id })
                    )
                    if (promoted.length === 0) {
                        yield* database.use((tx) =>
                            tx.insert(projectCollaborators).values({
                                id: randomUUID(),
                                projectId: offer.projectId,
                                userId: offer.toUserId,
                                role: 'owner',
                                permissions: null,
                                invitedBy: offer.fromUserId,
                                invitedAt: now,
                                acceptedAt: now,
                                createdAt: now,
                                updatedAt: now,
                            })
                        )
                    }

                    yield* database.use((tx) =>
                        tx
                            .update(projectTransferOffers)
                            .set({
                                status: 'accepted',
                                resolvedAt: now,
                                resolvedBy: requesterId,
                            })
                            .where(eq(projectTransferOffers.id, offer.id))
                    )
                    yield* database.use((tx) =>
                        tx.insert(localEventOutbox).values(
                            outboxRow('project.ownerTransferred', updated, {
                                projectId: offer.projectId,
                                previousOwnerId: offer.fromUserId,
                                ownerId: offer.toUserId,
                            })
                        )
                    )
                    return {
                        ok: true as const,
                        projectId: offer.projectId,
                        previousOwnerId: offer.fromUserId,
                        ownerId: offer.toUserId,
                    }
                })
            )
        })
    }

    // ========================================
    // ENVIRONMENTS
    // ========================================

    findEnvironmentsByProject(projectId: string, kind?: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const conditions = [
                    eq(environments.projectId, projectId),
                    eq(environments.organizationId, currentOrganizationId()),
                ]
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
                    .where(
                        and(
                            eq(environments.id, environmentId),
                            eq(
                                environments.organizationId,
                                currentOrganizationId()
                            )
                        )
                    )
                    .limit(1)
                return row ? transformEnvironment(row) : null
            })
        })
    }

    /**
     * The environment in this project that already owns `name` or `slug`, if
     * any (PROJ-050). Both columns are addressed by deploy references, so a
     * collision in either is a conflict. `excludeId` lets a rename keep its own
     * name/slug.
     */
    findEnvironmentNameOrSlugInProject(
        projectId: string,
        name: string,
        slug: string,
        excludeId?: string
    ) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const [row] = await db
                    .select({
                        name: environments.name,
                        slug: environments.slug,
                    })
                    .from(environments)
                    .where(
                        and(
                            eq(environments.projectId, projectId),
                            eq(
                                environments.organizationId,
                                currentOrganizationId()
                            ),
                            or(
                                eq(environments.name, name),
                                eq(environments.slug, slug)
                            ),
                            excludeId
                                ? ne(environments.id, excludeId)
                                : undefined
                        )
                    )
                    .limit(1)
                return row ?? null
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

    /**
     * Every service↔environment link for an environment, enabled or not. The
     * delete contract refuses while any exist, because deleting the environment
     * would cascade their overrides with them.
     */
    countServiceEnvironmentLinks(environmentId: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const [row] = await db
                    .select({ count: count() })
                    .from(serviceEnvironments)
                    .where(eq(serviceEnvironments.environmentId, environmentId))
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

    /**
     * The newest SUCCESSFUL deployment that would have picked up a variable of
     * this scope.
     *
     * Used by app-secret rotation: a previous generation stays valid until the
     * scope redeploys successfully, because that is the first moment every
     * running workload has the new value. An environment-layer row (`serviceId`
     * null) is retired by any service's success in the environment.
     */
    latestSuccessfulDeploymentAt(
        environmentId: string,
        serviceId?: string | null
    ) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const rows = await db
                    .select({
                        completedAt: deployments.deployCompletedAt,
                        createdAt: deployments.createdAt,
                    })
                    .from(deployments)
                    .where(
                        and(
                            eq(deployments.environmentId, environmentId),
                            eq(
                                deployments.organizationId,
                                currentOrganizationId()
                            ),
                            eq(deployments.status, 'success'),
                            ...(serviceId === undefined || serviceId === null
                                ? []
                                : [eq(deployments.serviceId, serviceId)])
                        )
                    )
                    .orderBy(desc(deployments.createdAt))
                    .limit(1)
                const row = rows[0]
                return row === undefined
                    ? null
                    : (row.completedAt ?? row.createdAt)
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
                    .where(
                        and(
                            eq(environments.id, environmentId),
                            eq(
                                environments.organizationId,
                                currentOrganizationId()
                            )
                        )
                    )
            })
        })
    }

    createEnvironment(data: EnvironmentCreateInput) {
        return Effect.gen(function* () {
            const database = yield* ProjectDb
            const slug = environmentSlug(data.name)
            const inserted = yield* translateUniqueViolation(
                database.use((db) =>
                    db
                        .insert(environments)
                        .values({
                            id: randomUUID(),
                            organizationId: currentOrganizationId(),
                            projectId: data.projectId,
                            name: data.name,
                            slug,
                            description: data.description ?? null,
                            kind: data.kind,
                            type: data.type,
                            rules: data.rules ?? null,
                            trigger: data.trigger ?? null,
                            status: 'pending',
                            isActive: true,
                            domainConfig: data.domainConfig ?? null,
                            networkConfig: data.networkConfig ?? null,
                            deploymentConfig: data.deploymentConfig ?? null,
                            resourceLimits: data.resourceLimits ?? null,
                            previewSettings: data.previewSettings ?? null,
                            // No column for the approval gate: it lives beside
                            // the rest of the environment's metadata.
                            metadata: {
                                ...(data.metadata ?? {}),
                                requireApproval: data.requireApproval ?? false,
                            },
                            createdBy: data.createdBy,
                            createdAt: new Date(),
                            updatedAt: new Date(),
                        })
                        .returning()
                )
            )
            const [row] = inserted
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
                // The pause fields are spelled out until the schema dist
                // types are rebuilt with the 0215 columns; the runtime
                // schema already carries them.
                const updates: Partial<typeof environments.$inferInsert> & {
                    pausedAt?: Date | null
                    pausedBy?: string | null
                    pausedStatus?: EnvironmentUpdateInput['pausedStatus']
                } = {
                    updatedAt: new Date(),
                }
                if (data.name !== undefined) {
                    updates.name = data.name
                    updates.slug = environmentSlug(data.name)
                }
                if (data.kind !== undefined) updates.kind = data.kind
                if (data.rules !== undefined) updates.rules = data.rules
                if (data.trigger !== undefined) updates.trigger = data.trigger
                if (data.type !== undefined) updates.type = data.type
                if (data.description !== undefined)
                    updates.description = data.description
                if (data.isActive !== undefined)
                    updates.isActive = data.isActive
                if (data.status !== undefined) updates.status = data.status
                // E03 pause stamp. A bare `isActive: true` through this generic
                // writer is the legacy resume: clear the stamp in the same
                // write so the `environments_active_paused_at_check` invariant
                // (active ⇒ paused_at null) holds through either door. An
                // explicit pausedAt/pausedBy/pausedStatus always wins.
                if (data.pausedAt !== undefined)
                    updates.pausedAt = data.pausedAt
                else if (data.isActive === true) updates.pausedAt = null
                if (data.pausedBy !== undefined)
                    updates.pausedBy = data.pausedBy
                else if (data.isActive === true) updates.pausedBy = null
                if (data.pausedStatus !== undefined)
                    updates.pausedStatus = data.pausedStatus
                else if (data.isActive === true) updates.pausedStatus = null
                if (data.domainConfig !== undefined)
                    updates.domainConfig = data.domainConfig
                if (data.networkConfig !== undefined)
                    updates.networkConfig = data.networkConfig
                if (data.deploymentConfig !== undefined)
                    updates.deploymentConfig = data.deploymentConfig
                if (data.resourceLimits !== undefined)
                    updates.resourceLimits = data.resourceLimits
                if (data.previewSettings !== undefined)
                    updates.previewSettings = data.previewSettings
                if (
                    data.requireApproval !== undefined &&
                    data.metadata === undefined
                ) {
                    // The gate is a `metadata` key, so patch the stored JSONB in
                    // place instead of clobbering the other entries.
                    updates.metadata =
                        sql`jsonb_set(coalesce(${environments.metadata}, '{}'::jsonb), '{requireApproval}', to_jsonb(${data.requireApproval}::boolean))` as unknown as (typeof environments.$inferInsert)['metadata']
                } else if (data.metadata !== undefined) {
                    updates.metadata = {
                        ...(data.metadata as Record<string, unknown>),
                        ...(data.requireApproval === undefined
                            ? {}
                            : { requireApproval: data.requireApproval }),
                    }
                }

                const [row] = await db
                    .update(environments)
                    .set(updates)
                    .where(
                        and(
                            eq(environments.id, environmentId),
                            eq(
                                environments.organizationId,
                                currentOrganizationId()
                            )
                        )
                    )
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
                    .where(
                        and(
                            eq(environments.id, environmentId),
                            eq(
                                environments.organizationId,
                                currentOrganizationId()
                            )
                        )
                    )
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
                    .where(
                        and(
                            eq(services.id, serviceId),
                            eq(services.organizationId, currentOrganizationId())
                        )
                    )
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
                    .where(
                        and(
                            eq(services.projectId, projectId),
                            eq(services.organizationId, currentOrganizationId())
                        )
                    )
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
            const database = yield* ProjectDb
            const [row] = yield* database.use(async (db) => {
                const upserted = await db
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
                return upserted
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

    findTemplatesByProject(projectId: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                // PROJ-008: a template is visible to the project that owns it and
                // to every project when it has no owner (platform-curated ones).
                const rows = await db
                    .select()
                    .from(variableTemplates)
                    .where(
                        or(
                            eq(variableTemplates.projectId, projectId),
                            isNull(variableTemplates.projectId)
                        )
                    )
                    .orderBy(desc(variableTemplates.updatedAt))
                return rows.map(transformTemplate)
            })
        })
    }

    findTemplateById(templateId: string, projectId: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const [row] = await db
                    .select()
                    .from(variableTemplates)
                    .where(
                        and(
                            eq(variableTemplates.id, templateId),
                            // Readable by its owner, and by every project when the
                            // row has no owner (platform-curated).
                            or(
                                eq(variableTemplates.projectId, projectId),
                                isNull(variableTemplates.projectId)
                            )
                        )
                    )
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
                        projectId: data.projectId ?? null,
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

    updateTemplate(
        templateId: string,
        projectId: string,
        data: TemplateUpdateInput
    ) {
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
                    .where(
                        and(
                            eq(variableTemplates.id, templateId),
                            eq(variableTemplates.projectId, projectId)
                        )
                    )
                    .returning()
                return row ? transformTemplate(row) : null
            })
        })
    }

    deleteTemplate(templateId: string, projectId: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            yield* attempt(async () => {
                await db
                    .delete(variableTemplates)
                    .where(
                        and(
                            eq(variableTemplates.id, templateId),
                            eq(variableTemplates.projectId, projectId)
                        )
                    )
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

    /** The caller's own user row (accepting an invitation compares emails). */
    findUserById(userId: string) {
        return Effect.gen(function* () {
            const { db } = yield* DatabasePort
            return yield* attempt(async () => {
                const [row] = await db
                    .select()
                    .from(user)
                    .where(eq(user.id, userId))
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
