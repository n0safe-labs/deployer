import { and, asc, eq, ilike, inArray, or } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { notificationIncidents } from '@deployer/schema/global/platform/notifications'
import {
    projects,
    projectCollaborators,
    services,
} from '@deployer/schema/global/project/deployment'
import { projectDomains } from '@deployer/schema/global/project/domain'
import { groups } from '@deployer/schema/global/project/group'
import { deployments } from '@deployer/schema/global/runtime/deployment'
import { managedDatabases } from '@deployer/schema/global/runtime/managed-database'
import type { GlobalDatabase } from '@deployer/shared/core/modules/database/global/global-database/global-database.service'
import {
    DatabasePort,
    storage,
    type StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

import type { IncidentRowView } from '@/modules/inbox/incident-read-model/incident-read-model'

import {
    DOMAIN_READ_PROJECT_ROLES,
    READ_PROJECT_ROLES,
    type DatabaseSearchRow,
    type DomainSearchRow,
    type ProjectSearchRow,
    type ReleaseSearchRow,
    type SearchCallerScope,
    type ServiceSearchRow,
} from '../search.model'


/**
 * The search store: one visibility-scoped read per kind.
 *
 * ── WHY EVERY QUERY CARRIES THE CALLER'S SCOPE ──────────────────────────────
 * The scope is built from the session (person, platform role, active tenant)
 * and handed to every method explicitly, so a kind cannot quietly fall back to
 * an unscoped scan: the organization filter is unconditional where the table
 * carries it, tables without one join `projects` for it, and the project
 * narrowing is the accessible-project set the owning tiers compute (see the
 * model file for the per-kind sources). The incident rows carry neither a
 * tenant nor a project column; their only gate is the scope's incident
 * audience, enforced here as well as in the service, exactly as the inbox
 * controller enforces it.
 *
 * ── WHY THE PATTERN ARRIVES ESCAPED ─────────────────────────────────────────
 * The service escapes LIKE wildcards in the literal query and wraps it in
 * `%…%`; the repository only binds it. A `%` typed by a person matches a `%`
 * in a name, never a wildcard.
 *
 * ── WHY A CANDIDATE CAP ─────────────────────────────────────────────────────
 * A one-letter query in a large tenant could otherwise return every row to be
 * ranked in memory. The cap bounds the read; ordering by name then id keeps
 * the truncation deterministic. Counts are composed from these candidates, so
 * beyond the cap a count saturates rather than inventing precision.
 */
const CANDIDATE_CAP = 5_000
const INCIDENT_KEY_CAP = 500
const INCIDENT_ROW_CAP = 2_000

export type SearchRepositoryShape = {
    readonly projects: (
        scope: SearchCallerScope,
        pattern: string
    ) => Effect.Effect<
        readonly ProjectSearchRow[],
        StorageFailure,
        DatabasePort
    >
    readonly services: (
        scope: SearchCallerScope,
        pattern: string
    ) => Effect.Effect<
        readonly ServiceSearchRow[],
        StorageFailure,
        DatabasePort
    >
    readonly releases: (
        scope: SearchCallerScope,
        pattern: string
    ) => Effect.Effect<
        readonly ReleaseSearchRow[],
        StorageFailure,
        DatabasePort
    >
    readonly databases: (
        scope: SearchCallerScope,
        pattern: string
    ) => Effect.Effect<
        readonly DatabaseSearchRow[],
        StorageFailure,
        DatabasePort
    >
    readonly domains: (
        scope: SearchCallerScope,
        pattern: string
    ) => Effect.Effect<readonly DomainSearchRow[], StorageFailure, DatabasePort>
    readonly incidents: (
        scope: SearchCallerScope,
        pattern: string
    ) => Effect.Effect<readonly IncidentRowView[], StorageFailure, DatabasePort>
}

/**
 * The projects a person may read in this tenant: owned, or shared through a
 * collaborator row — tier/project's `findAccessibleProjectIds`, replicated.
 * `roles` narrows the shared half to the read roles the owning tier requires
 * (tier/runtime deployment and database reads); null takes any collaborator.
 */
async function accessibleProjectIds(
    db: GlobalDatabase,
    scope: SearchCallerScope,
    roles: readonly string[] | null
): Promise<readonly string[]> {
    const owned = await db
        .select({ id: projects.id })
        .from(projects)
        .where(
            and(
                eq(projects.organizationId, scope.organizationId),
                eq(projects.ownerId, scope.userId)
            )
        )
    const sharedClauses = [
        eq(projectCollaborators.userId, scope.userId),
        eq(projects.organizationId, scope.organizationId),
    ]
    if (roles !== null) {
        sharedClauses.push(inArray(projectCollaborators.role, [...roles]))
    }
    const shared = await db
        .select({ id: projectCollaborators.projectId })
        .from(projectCollaborators)
        .innerJoin(projects, eq(projects.id, projectCollaborators.projectId))
        .where(and(...sharedClauses))
    return [...new Set([...owned, ...shared].map((row) => row.id))]
}

type GroupLink = {
    readonly id: string
    readonly parentId: string | null
    readonly slug: string
}

/**
 * The slug chain of each project's tree group (root-led), for `/groups/…`
 * paths. A project becomes one top-level group (`groups.project_id`); the
 * chain is walked level by level, bounded by the tree depth the UI enforces.
 * A project with no group row keeps a null chain and links to `/groups`.
 */
async function slugChainsForProjects(
    db: GlobalDatabase,
    organizationId: string,
    projectIds: readonly string[]
): Promise<ReadonlyMap<string, readonly string[]>> {
    const chains = new Map<string, readonly string[]>()
    if (projectIds.length === 0) return chains

    const links = new Map<string, GroupLink>()
    const own = await db
        .select({
            id: groups.id,
            parentId: groups.parentId,
            slug: groups.slug,
            projectId: groups.projectId,
        })
        .from(groups)
        .where(
            and(
                eq(groups.organizationId, organizationId),
                inArray(groups.projectId, [...projectIds])
            )
        )
        .orderBy(asc(groups.createdAt), asc(groups.id))
    const groupByProject = new Map<string, string>()
    for (const row of own) {
        links.set(row.id, row)
        if (row.projectId !== null && !groupByProject.has(row.projectId)) {
            groupByProject.set(row.projectId, row.id)
        }
    }

    let frontier = [...links.values()]
        .map((link) => link.parentId)
        .filter((id): id is string => id !== null)
    for (let depth = 0; depth < 10 && frontier.length > 0; depth += 1) {
        const missing = [...new Set(frontier)].filter((id) => !links.has(id))
        if (missing.length === 0) break
        const parents = await db
            .select({
                id: groups.id,
                parentId: groups.parentId,
                slug: groups.slug,
            })
            .from(groups)
            .where(
                and(
                    eq(groups.organizationId, organizationId),
                    inArray(groups.id, missing)
                )
            )
        for (const row of parents) links.set(row.id, row)
        frontier = parents
            .map((row) => row.parentId)
            .filter((id): id is string => id !== null)
    }

    for (const [projectId, groupId] of groupByProject) {
        const slugs: string[] = []
        const seen = new Set<string>()
        let current: string | null = groupId
        while (current !== null && !seen.has(current)) {
            seen.add(current)
            const link: GroupLink | undefined = links.get(current)
            if (link === undefined) break
            slugs.unshift(link.slug)
            current = link.parentId
        }
        if (slugs.length > 0) chains.set(projectId, slugs)
    }
    return chains
}

export class SearchRepository extends Context.Service<
    SearchRepository,
    SearchRepositoryShape
>()('bff/SearchRepository') {
    static readonly live = class SearchRepositoryImpl implements SearchRepositoryShape {
        projects(
            scope: SearchCallerScope,
            pattern: string
        ): ReturnType<SearchRepositoryShape['projects']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const clauses = [
                        eq(projects.organizationId, scope.organizationId),
                        ilike(projects.name, pattern),
                    ]
                    if (!scope.platformAdmin) {
                        const ids = await accessibleProjectIds(db, scope, null)
                        if (ids.length === 0) return []
                        clauses.push(inArray(projects.id, [...ids]))
                    }
                    const rows = await db
                        .select({
                            id: projects.id,
                            name: projects.name,
                            description: projects.description,
                            baseDomain: projects.baseDomain,
                        })
                        .from(projects)
                        .where(and(...clauses))
                        .orderBy(asc(projects.name), asc(projects.id))
                        .limit(CANDIDATE_CAP)
                    const chains = await slugChainsForProjects(
                        db,
                        scope.organizationId,
                        rows.map((row) => row.id)
                    )
                    return rows.map((row): ProjectSearchRow => ({
                        ...row,
                        slugChain: chains.get(row.id) ?? null,
                    }))
                })
            })
        }

        services(
            scope: SearchCallerScope,
            pattern: string
        ): ReturnType<SearchRepositoryShape['services']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const clauses = [
                        eq(services.organizationId, scope.organizationId),
                        ilike(services.name, pattern),
                    ]
                    if (!scope.platformAdmin) {
                        const ids = await accessibleProjectIds(db, scope, null)
                        if (ids.length === 0) return []
                        clauses.push(inArray(services.projectId, [...ids]))
                    }
                    return await db
                        .select({
                            id: services.id,
                            name: services.name,
                            description: services.description,
                            type: services.type,
                            projectId: services.projectId,
                        })
                        .from(services)
                        .where(and(...clauses))
                        .orderBy(asc(services.name), asc(services.id))
                        .limit(CANDIDATE_CAP)
                })
            })
        }

        releases(
            scope: SearchCallerScope,
            pattern: string
        ): ReturnType<SearchRepositoryShape['releases']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const clauses = [
                        eq(deployments.organizationId, scope.organizationId),
                        or(
                            ilike(deployments.containerName, pattern),
                            ilike(services.name, pattern)
                        ),
                    ]
                    if (!scope.platformOperator) {
                        const ids = await accessibleProjectIds(
                            db,
                            scope,
                            READ_PROJECT_ROLES
                        )
                        if (ids.length === 0) return []
                        clauses.push(inArray(services.projectId, [...ids]))
                    }
                    return await db
                        .select({
                            id: deployments.id,
                            containerName: deployments.containerName,
                            environment: deployments.environment,
                            status: deployments.status,
                            serviceId: deployments.serviceId,
                            serviceName: services.name,
                            projectId: services.projectId,
                        })
                        .from(deployments)
                        .innerJoin(
                            services,
                            eq(services.id, deployments.serviceId)
                        )
                        .where(and(...clauses))
                        .orderBy(
                            asc(services.name),
                            asc(deployments.containerName),
                            asc(deployments.id)
                        )
                        .limit(CANDIDATE_CAP)
                })
            })
        }

        databases(
            scope: SearchCallerScope,
            pattern: string
        ): ReturnType<SearchRepositoryShape['databases']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    // `managed_databases` carries no tenant column: the tenant
                    // arrives through its project, and the password column is
                    // never selected.
                    const clauses = [
                        eq(projects.organizationId, scope.organizationId),
                        ilike(managedDatabases.name, pattern),
                    ]
                    if (!scope.platformOperator) {
                        const ids = await accessibleProjectIds(
                            db,
                            scope,
                            READ_PROJECT_ROLES
                        )
                        if (ids.length === 0) return []
                        clauses.push(
                            inArray(managedDatabases.projectId, [...ids])
                        )
                    }
                    return await db
                        .select({
                            id: managedDatabases.id,
                            name: managedDatabases.name,
                            engine: managedDatabases.engine,
                            status: managedDatabases.status,
                            projectId: managedDatabases.projectId,
                        })
                        .from(managedDatabases)
                        .innerJoin(
                            projects,
                            eq(projects.id, managedDatabases.projectId)
                        )
                        .where(and(...clauses))
                        .orderBy(
                            asc(managedDatabases.name),
                            asc(managedDatabases.id)
                        )
                        .limit(CANDIDATE_CAP)
                })
            })
        }

        domains(
            scope: SearchCallerScope,
            pattern: string
        ): ReturnType<SearchRepositoryShape['domains']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    // `project_domains` carries no tenant column either; the
                    // tenant and the `domain:read` audience both arrive through
                    // the project. No platform bypass is replicated here.
                    const ids = await accessibleProjectIds(
                        db,
                        scope,
                        DOMAIN_READ_PROJECT_ROLES
                    )
                    if (ids.length === 0) return []
                    const rows = await db
                        .select({
                            id: projectDomains.id,
                            domain: projectDomains.domain,
                            verificationStatus:
                                projectDomains.verificationStatus,
                            projectId: projectDomains.projectId,
                        })
                        .from(projectDomains)
                        .innerJoin(
                            projects,
                            eq(projects.id, projectDomains.projectId)
                        )
                        .where(
                            and(
                                eq(
                                    projects.organizationId,
                                    scope.organizationId
                                ),
                                ilike(projectDomains.domain, pattern),
                                inArray(projectDomains.projectId, [...ids])
                            )
                        )
                        .orderBy(
                            asc(projectDomains.domain),
                            asc(projectDomains.id)
                        )
                        .limit(CANDIDATE_CAP)
                    const chains = await slugChainsForProjects(
                        db,
                        scope.organizationId,
                        rows.map((row) => row.projectId)
                    )
                    return rows.map((row): DomainSearchRow => ({
                        ...row,
                        slugChain: chains.get(row.projectId) ?? null,
                    }))
                })
            })
        }

        incidents(
            scope: SearchCallerScope,
            pattern: string
        ): ReturnType<SearchRepositoryShape['incidents']> {
            if (!scope.incidentAudience) {
                return Effect.succeed([])
            }
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const matched = await db
                        .select({
                            resourceKey: notificationIncidents.resourceKey,
                        })
                        .from(notificationIncidents)
                        .where(
                            or(
                                ilike(notificationIncidents.eventType, pattern),
                                ilike(
                                    notificationIncidents.resourceKey,
                                    pattern
                                )
                            )
                        )
                        .limit(INCIDENT_KEY_CAP)
                    const keys = [
                        ...new Set(matched.map((row) => row.resourceKey)),
                    ]
                    if (keys.length === 0) return []
                    const rows = await db
                        .select()
                        .from(notificationIncidents)
                        .where(inArray(notificationIncidents.resourceKey, keys))
                        .orderBy(
                            asc(notificationIncidents.createdAt),
                            asc(notificationIncidents.id)
                        )
                        .limit(INCIDENT_ROW_CAP)
                    return rows.map((row): IncidentRowView => ({
                        id: row.id,
                        channelId: row.channelId,
                        resourceKey: row.resourceKey,
                        eventType: row.eventType,
                        state: row.state,
                        createdAt: row.createdAt.toISOString(),
                        updatedAt: row.updatedAt.toISOString(),
                        notifyCount: row.notifyCount,
                    }))
                })
            })
        }
    }
}
