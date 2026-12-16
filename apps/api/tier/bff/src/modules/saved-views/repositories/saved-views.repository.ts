import { and, asc, eq, inArray, or, sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import type {
    SavedViewFilters,
    SavedViewScope,
} from '@deployer/bff-contracts/modules/saved-views'
import { organizationMember } from '@deployer/schema/global/identity/organization'
import {
    savedViews,
    type SavedViewRow,
} from '@deployer/schema/global/platform/saved-view'
import {
    projects,
    projectCollaborators,
} from '@deployer/schema/global/project/deployment'
import {
    DatabasePort,
    storage,
    type StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

import type { SavedViewRecord } from '../saved-views.model'

/**
 * The saved-view store, and the project-read predicate it needs.
 *
 * ── WHY THE PREDICATE IS OWNER-OR-COLLABORATOR, REPLICATED HERE ─────────────
 * The project service owns project visibility, but it exposes no exported
 * "can this caller read this project" helper the BFF can reuse (its reads
 * are forwarded screen queries). So this module replicates the project
 * tier's own predicate — the row's `owner_id` is the caller, or a
 * `project_collaborators` row names the caller — the same two selects the
 * project service's shared-project listing uses
 * (`apps/api/tier/project/src/modules/project/repositories/project.repository.ts`).
 * It lives in this repository only, is read-only, and never widens access on
 * its own: the service asks, the repository answers yes or no.
 *
 * ── WHY THE UPSERT BRANCHES ON SCOPE ────────────────────────────────────────
 * The table's uniqueness is three partial indexes, one per scope. Postgres
 * only fires `ON CONFLICT` against the index whose predicate matches, so a
 * user-scope insert must name the owner index (with its `scope='user'`
 * targetWhere), a project-scope insert the project index, and an
 * organization-scope insert the organization index. Branching on the validated
 * scope here is what makes the POST idempotent per name without a
 * read-then-write race.
 *
 * ── WHY `findById` IS UNSCOPED ──────────────────────────────────────────────
 * Visibility is scope-dependent (own user view, or any project view whose
 * project the caller can still read), which is two questions the service
 * answers with `canReadProject`. The repository therefore fetches the row
 * by id and the service decides; the row never reaches the caller directly.
 */

const toRecord = (row: SavedViewRow): SavedViewRecord => ({
    id: row.id,
    ownerId: row.ownerId,
    projectId: row.projectId,
    organizationId: row.organizationId,
    scope: row.scope,
    screen: row.screen,
    name: row.name,
    filters: row.filters,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
})

export type SavedViewUpsertInput = {
    readonly ownerId: string
    readonly projectId: string | null
    readonly organizationId: string | null
    readonly scope: SavedViewScope
    readonly screen: string
    readonly name: string
    readonly filters: SavedViewFilters
}

export type SavedViewPatch = {
    readonly name?: string
    readonly filters?: SavedViewFilters
}

export type SavedViewVisibleList = {
    readonly ownerId: string
    readonly screen?: string
    readonly projectIds: readonly string[]
    /**
     * The active tenant whose organization views are visible; null when the
     * caller is not a member of the active organization (so none are listed).
     */
    readonly organizationId: string | null
}

export type SavedViewScopeRows = {
    readonly scope: SavedViewScope
    readonly ownerId: string
    readonly projectId: string | null
    readonly organizationId: string | null
    readonly screen: string
}

export type SavedViewsRepositoryShape = {
    /** User views of the owner plus project/organization views visible to them. */
    readonly listVisible: (
        input: SavedViewVisibleList
    ) => Effect.Effect<readonly SavedViewRecord[], StorageFailure, DatabasePort>
    /** The row by id, unscoped; the service decides visibility. */
    readonly findById: (
        id: string
    ) => Effect.Effect<SavedViewRecord | null, StorageFailure, DatabasePort>
    /** Every row in one uniqueness scope (rename-collision scan). */
    readonly listScopeRows: (
        input: SavedViewScopeRows
    ) => Effect.Effect<readonly SavedViewRecord[], StorageFailure, DatabasePort>
    /** Insert, or replace the filters of the same-named row in scope. */
    readonly upsertView: (
        input: SavedViewUpsertInput
    ) => Effect.Effect<SavedViewRecord, StorageFailure, DatabasePort>
    /** Apply a rename/filter patch; `null` when the row vanished mid-write. */
    readonly updateView: (
        id: string,
        patch: SavedViewPatch
    ) => Effect.Effect<SavedViewRecord | null, StorageFailure, DatabasePort>
    readonly deleteById: (
        id: string
    ) => Effect.Effect<boolean, StorageFailure, DatabasePort>
    /** Owner or collaborator in this tenant — the project tier's own read predicate. */
    readonly canReadProject: (
        projectId: string,
        userId: string,
        organizationId: string
    ) => Effect.Effect<boolean, StorageFailure, DatabasePort>
    readonly readableProjectIds: (
        userId: string,
        organizationId: string
    ) => Effect.Effect<readonly string[], StorageFailure, DatabasePort>
    /** Whether the caller belongs to the active organization. */
    readonly isOrganizationMember: (
        organizationId: string,
        userId: string
    ) => Effect.Effect<boolean, StorageFailure, DatabasePort>
}

export class SavedViewsRepository extends Context.Service<
    SavedViewsRepository,
    SavedViewsRepositoryShape
>()('bff/SavedViewsRepository') {
    static readonly live = class SavedViewsRepositoryImpl implements SavedViewsRepositoryShape {
        listVisible(
            input: SavedViewVisibleList
        ): ReturnType<SavedViewsRepositoryShape['listVisible']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const clauses = [
                        and(
                            eq(savedViews.scope, 'user'),
                            eq(savedViews.ownerId, input.ownerId)
                        ),
                        ...(input.projectIds.length === 0
                            ? []
                            : [
                                  and(
                                      eq(savedViews.scope, 'project'),
                                      inArray(savedViews.projectId, [
                                          ...input.projectIds,
                                      ])
                                  ),
                              ]),
                        ...(input.organizationId === null
                            ? []
                            : [
                                  and(
                                      eq(savedViews.scope, 'organization'),
                                      eq(
                                          savedViews.organizationId,
                                          input.organizationId
                                      )
                                  ),
                              ]),
                    ]
                    const rows = await db
                        .select()
                        .from(savedViews)
                        .where(
                            and(
                                or(...clauses),
                                ...(input.screen === undefined
                                    ? []
                                    : [eq(savedViews.screen, input.screen)])
                            )
                        )
                        .orderBy(asc(savedViews.name), asc(savedViews.id))
                    return rows.map(toRecord)
                })
            })
        }

        findById(
            id: string
        ): ReturnType<SavedViewsRepositoryShape['findById']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const [row] = await db
                        .select()
                        .from(savedViews)
                        .where(eq(savedViews.id, id))
                        .limit(1)
                    return row === undefined ? null : toRecord(row)
                })
            })
        }

        listScopeRows(
            input: SavedViewScopeRows
        ): ReturnType<SavedViewsRepositoryShape['listScopeRows']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const ownerClause =
                        input.scope === 'project'
                            ? eq(savedViews.projectId, input.projectId ?? '')
                            : input.scope === 'organization'
                              ? eq(
                                    savedViews.organizationId,
                                    input.organizationId ?? ''
                                )
                              : eq(savedViews.ownerId, input.ownerId)
                    const rows = await db
                        .select()
                        .from(savedViews)
                        .where(
                            and(
                                eq(savedViews.scope, input.scope),
                                eq(savedViews.screen, input.screen),
                                ownerClause
                            )
                        )
                    return rows.map(toRecord)
                })
            })
        }

        upsertView(
            input: SavedViewUpsertInput
        ): ReturnType<SavedViewsRepositoryShape['upsertView']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const now = new Date()
                return yield* storage(database, async (db) => {
                    const base = db.insert(savedViews).values({
                        ownerId: input.ownerId,
                        projectId: input.projectId,
                        organizationId: input.organizationId,
                        scope: input.scope,
                        screen: input.screen,
                        name: input.name,
                        filters: input.filters,
                        createdAt: now,
                        updatedAt: now,
                    })
                    const [row] =
                        input.scope === 'project'
                            ? await base
                                  .onConflictDoUpdate({
                                      target: [
                                          savedViews.projectId,
                                          savedViews.screen,
                                          savedViews.name,
                                      ],
                                      targetWhere: sql`${savedViews.scope} = 'project'`,
                                      set: {
                                          filters: input.filters,
                                          updatedAt: now,
                                      },
                                  })
                                  .returning()
                            : input.scope === 'organization'
                              ? await base
                                    .onConflictDoUpdate({
                                        target: [
                                            savedViews.organizationId,
                                            savedViews.screen,
                                            savedViews.name,
                                        ],
                                        targetWhere: sql`${savedViews.scope} = 'organization'`,
                                        set: {
                                            filters: input.filters,
                                            updatedAt: now,
                                        },
                                    })
                                    .returning()
                              : await base
                                    .onConflictDoUpdate({
                                        target: [
                                            savedViews.ownerId,
                                            savedViews.screen,
                                            savedViews.name,
                                        ],
                                        targetWhere: sql`${savedViews.scope} = 'user'`,
                                        set: {
                                            filters: input.filters,
                                            updatedAt: now,
                                        },
                                    })
                                    .returning()
                    if (row === undefined) {
                        throw new Error('saved view upsert returned no row')
                    }
                    return toRecord(row)
                })
            })
        }

        updateView(
            id: string,
            patch: SavedViewPatch
        ): ReturnType<SavedViewsRepositoryShape['updateView']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const now = new Date()
                return yield* storage(database, async (db) => {
                    const [row] = await db
                        .update(savedViews)
                        .set({
                            ...(patch.name === undefined
                                ? {}
                                : { name: patch.name }),
                            ...(patch.filters === undefined
                                ? {}
                                : { filters: patch.filters }),
                            updatedAt: now,
                        })
                        .where(eq(savedViews.id, id))
                        .returning()
                    return row === undefined ? null : toRecord(row)
                })
            })
        }

        deleteById(
            id: string
        ): ReturnType<SavedViewsRepositoryShape['deleteById']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const deleted = await db
                        .delete(savedViews)
                        .where(eq(savedViews.id, id))
                        .returning({ id: savedViews.id })
                    return deleted.length > 0
                })
            })
        }

        canReadProject(
            projectId: string,
            userId: string,
            organizationId: string
        ): ReturnType<SavedViewsRepositoryShape['canReadProject']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const [project] = await db
                        .select({ ownerId: projects.ownerId })
                        .from(projects)
                        .where(
                            and(
                                eq(projects.id, projectId),
                                eq(projects.organizationId, organizationId)
                            )
                        )
                        .limit(1)
                    if (project === undefined) return false
                    if (project.ownerId === userId) return true
                    const [collaborator] = await db
                        .select({ id: projectCollaborators.id })
                        .from(projectCollaborators)
                        .where(
                            and(
                                eq(projectCollaborators.projectId, projectId),
                                eq(projectCollaborators.userId, userId)
                            )
                        )
                        .limit(1)
                    return collaborator !== undefined
                })
            })
        }

        readableProjectIds(
            userId: string,
            organizationId: string
        ): ReturnType<SavedViewsRepositoryShape['readableProjectIds']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const owned = await db
                        .select({ id: projects.id })
                        .from(projects)
                        .where(
                            and(
                                eq(projects.ownerId, userId),
                                eq(projects.organizationId, organizationId)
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
                                eq(projects.organizationId, organizationId)
                            )
                        )
                    return [
                        ...new Set([
                            ...owned.map((row) => row.id),
                            ...shared.map((row) => row.id),
                        ]),
                    ]
                })
            })
        }

        isOrganizationMember(
            organizationId: string,
            userId: string
        ): ReturnType<SavedViewsRepositoryShape['isOrganizationMember']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, async (db) => {
                    const [row] = await db
                        .select({ id: organizationMember.id })
                        .from(organizationMember)
                        .where(
                            and(
                                eq(
                                    organizationMember.organizationId,
                                    organizationId
                                ),
                                eq(organizationMember.userId, userId)
                            )
                        )
                        .limit(1)
                    return row !== undefined
                })
            })
        }
    }
}
