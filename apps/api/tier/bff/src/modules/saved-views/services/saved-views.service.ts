import { Context, Effect } from 'effect'

import type {
    CreateSavedViewRequest,
    FavouriteResource,
    FavouriteResourceList,
    FavouriteResourceRequest,
    FavouriteToggleResult,
    RecentResource,
    RecentResourceList,
    RecordRecentResourceRequest,
    SavedView,
    SavedViewList,
    SavedViewListQuery,
    UpdateSavedViewRequest,
} from '@deployer/bff-contracts/modules/saved-views'
import type { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'

import { ResourceShortcutsRepository } from '../repositories/resource-shortcuts.repository'
import { SavedViewsRepository } from '../repositories/saved-views.repository'
import {
    FavouriteResourceNotFoundError,
    RecentResourceNotFoundError,
    ResourceShortcutInvalidError,
    SavedViewInvalidError,
    SavedViewNameTakenError,
    SavedViewNotFoundError,
    SavedViewOrganizationForbiddenError,
    SavedViewProjectNotFoundError,
} from '../saved-views.errors'
import {
    clampRecentLimit,
    normalizeResourceShortcut,
    normalizeSavedViewName,
    savedViewNameCollision,
    toFavouriteResource,
    toRecentResource,
    toSavedView,
    type SavedViewRecord,
} from '../saved-views.model'

/**
 * Saved views, recents and favourites: the caller's own discovery rows.
 *
 * ── WHY VISIBILITY IS DECIDED HERE, NOT IN SQL ──────────────────────────────
 * A user view answers to its owner; a project view answers to anyone who can
 * still read the project in the active tenant; an organization view answers to
 * members of the active tenant and never crosses into another organization.
 * The project/organization predicates are answered by the repository as
 * booleans, so the service composes: fetch the row, then ask. Every refusal
 * for a row the caller may not see is the same `SavedViewNotFoundError` a
 * missing id gets — the list, the patch and the delete cannot be used to
 * enumerate other people's views.
 *
 * ── WHY CREATE IS AN UPSERT BUT RENAME IS A CONFLICT ────────────────────────
 * "Save view" under a name the caller already used is the services screen's
 * existing localStorage behaviour (replace that view), so POST upserts on
 * (scope owner, screen, name) and returns the existing row. A PATCH rename
 * is a different promise — "rename THIS view" — so landing on a sibling's
 * name is a 409 the caller must resolve, never a silent merge of two views.
 *
 * ── WHY THE SHORTCUTS RE-VALIDATE ───────────────────────────────────────────
 * The contract bounds kind/resourceId/name/path at the HTTP boundary. The
 * service normalizes again (`normalizeResourceShortcut`) because the store's
 * CHECKs are the last line, not the first honest error, and a future direct
 * caller must not be able to store what the screen cannot render.
 */

export type SavedViewsServiceReads =
    SavedViewsRepository | ResourceShortcutsRepository | DatabasePort

export type SavedViewsServiceShape = {
    readonly listViews: (
        userId: string,
        query: SavedViewListQuery
    ) => Effect.Effect<SavedViewList, unknown, SavedViewsServiceReads>
    readonly createView: (
        userId: string,
        input: CreateSavedViewRequest
    ) => Effect.Effect<SavedView, unknown, SavedViewsServiceReads>
    readonly updateView: (
        userId: string,
        id: string,
        input: UpdateSavedViewRequest
    ) => Effect.Effect<SavedView, unknown, SavedViewsServiceReads>
    readonly removeView: (
        userId: string,
        id: string
    ) => Effect.Effect<
        { readonly deleted: true },
        unknown,
        SavedViewsServiceReads
    >
    readonly listRecents: (
        userId: string,
        limit: number | undefined
    ) => Effect.Effect<RecentResourceList, unknown, SavedViewsServiceReads>
    readonly recordRecent: (
        userId: string,
        input: RecordRecentResourceRequest
    ) => Effect.Effect<RecentResource, unknown, SavedViewsServiceReads>
    readonly removeRecent: (
        userId: string,
        id: string
    ) => Effect.Effect<
        { readonly deleted: true },
        unknown,
        SavedViewsServiceReads
    >
    readonly listFavourites: (
        userId: string
    ) => Effect.Effect<FavouriteResourceList, unknown, SavedViewsServiceReads>
    readonly createFavourite: (
        userId: string,
        input: FavouriteResourceRequest
    ) => Effect.Effect<FavouriteResource, unknown, SavedViewsServiceReads>
    readonly removeFavourite: (
        userId: string,
        id: string
    ) => Effect.Effect<
        { readonly deleted: true },
        unknown,
        SavedViewsServiceReads
    >
    readonly toggleFavourite: (
        userId: string,
        input: FavouriteResourceRequest
    ) => Effect.Effect<FavouriteToggleResult, unknown, SavedViewsServiceReads>
}

/**
 * The row when this caller may see it: their own user view, a project view
 * whose project they can still read in the active tenant, or an organization
 * view of the active tenant when they are a member. Anything else is `null`,
 * which every caller turns into the same not-found — never a leak of which
 * half of the predicate failed.
 */
function visibleSavedView(userId: string, id: string) {
    return Effect.gen(function* () {
        const views = yield* SavedViewsRepository
        const organizationId = currentOrganizationId()
        const record = yield* views.findById(id)
        if (record === null) return null
        if (record.scope === 'user') {
            return record.ownerId === userId ? record : null
        }
        if (record.scope === 'organization') {
            if (
                record.organizationId === null ||
                record.organizationId !== organizationId
            ) {
                return null
            }
            const member = yield* views.isOrganizationMember(
                organizationId,
                userId
            )
            return member ? record : null
        }
        if (record.projectId === null) return null
        const readable = yield* views.canReadProject(
            record.projectId,
            userId,
            organizationId
        )
        return readable ? record : null
    })
}

class SavedViewsServiceImpl implements SavedViewsServiceShape {
    listViews(
        userId: string,
        query: SavedViewListQuery
    ): ReturnType<SavedViewsServiceShape['listViews']> {
        return Effect.gen(function* () {
            const views = yield* SavedViewsRepository
            const organizationId = currentOrganizationId()
            const member = yield* views.isOrganizationMember(
                organizationId,
                userId
            )
            const projectIds =
                query.projectId === undefined
                    ? yield* views.readableProjectIds(userId, organizationId)
                    : (yield* views.canReadProject(
                            query.projectId,
                            userId,
                            organizationId
                        ))
                      ? [query.projectId]
                      : []
            const records = yield* views.listVisible({
                ownerId: userId,
                projectIds,
                organizationId: member ? organizationId : null,
                ...(query.screen === undefined ? {} : { screen: query.screen }),
            })
            return { items: records.map(toSavedView) }
        })
    }

    createView(
        userId: string,
        input: CreateSavedViewRequest
    ): ReturnType<SavedViewsServiceShape['createView']> {
        return Effect.gen(function* () {
            const views = yield* SavedViewsRepository
            const organizationId = currentOrganizationId()
            const name = normalizeSavedViewName(input.name)
            if (name === null) {
                return yield* new SavedViewInvalidError({
                    reason: 'A view name needs 1–120 characters after trimming.',
                })
            }
            if (input.scope === 'organization') {
                if (input.projectId != null) {
                    return yield* new SavedViewInvalidError({
                        reason: 'An organization view has no project; omit projectId.',
                    })
                }
                const member = yield* views.isOrganizationMember(
                    organizationId,
                    userId
                )
                if (!member) {
                    return yield* new SavedViewOrganizationForbiddenError({
                        organizationId,
                    })
                }
                const record = yield* views.upsertView({
                    ownerId: userId,
                    projectId: null,
                    organizationId,
                    scope: 'organization',
                    screen: input.screen,
                    name,
                    filters: input.filters,
                })
                return toSavedView(record)
            }
            if (input.scope === 'user') {
                if (input.projectId != null) {
                    return yield* new SavedViewInvalidError({
                        reason: 'A user view has no project; omit projectId.',
                    })
                }
                const record = yield* views.upsertView({
                    ownerId: userId,
                    projectId: null,
                    organizationId: null,
                    scope: 'user',
                    screen: input.screen,
                    name,
                    filters: input.filters,
                })
                return toSavedView(record)
            }
            const projectId = input.projectId ?? null
            if (projectId === null) {
                return yield* new SavedViewInvalidError({
                    reason: 'A project view needs a projectId.',
                })
            }
            const readable = yield* views.canReadProject(
                projectId,
                userId,
                organizationId
            )
            if (!readable) {
                return yield* new SavedViewProjectNotFoundError({ projectId })
            }
            const record = yield* views.upsertView({
                ownerId: userId,
                projectId,
                organizationId: null,
                scope: 'project',
                screen: input.screen,
                name,
                filters: input.filters,
            })
            return toSavedView(record)
        })
    }

    updateView(
        userId: string,
        id: string,
        input: UpdateSavedViewRequest
    ): ReturnType<SavedViewsServiceShape['updateView']> {
        return Effect.gen(function* () {
            const views = yield* SavedViewsRepository
            const current: SavedViewRecord | null = yield* visibleSavedView(
                userId,
                id
            )
            if (current === null) {
                return yield* new SavedViewNotFoundError({ id })
            }
            let name: string | undefined
            if (input.name !== undefined) {
                const normalized = normalizeSavedViewName(input.name)
                if (normalized === null) {
                    return yield* new SavedViewInvalidError({
                        reason: 'A view name needs 1–120 characters after trimming.',
                    })
                }
                name = normalized
                if (name !== current.name) {
                    const siblings = yield* views.listScopeRows({
                        scope: current.scope,
                        ownerId: current.ownerId,
                        projectId: current.projectId,
                        organizationId: current.organizationId,
                        screen: current.screen,
                    })
                    const collision = savedViewNameCollision(siblings, {
                        scope: current.scope,
                        ownerId: current.ownerId,
                        projectId: current.projectId,
                        organizationId: current.organizationId,
                        screen: current.screen,
                        name,
                        excludeId: current.id,
                    })
                    if (collision !== null) {
                        return yield* new SavedViewNameTakenError({
                            name,
                            screen: current.screen,
                        })
                    }
                }
            }
            const updated = yield* views.updateView(id, {
                ...(name === undefined ? {} : { name }),
                ...(input.filters === undefined
                    ? {}
                    : { filters: input.filters }),
            })
            if (updated === null) {
                return yield* new SavedViewNotFoundError({ id })
            }
            return toSavedView(updated)
        })
    }

    removeView(
        userId: string,
        id: string
    ): ReturnType<SavedViewsServiceShape['removeView']> {
        return Effect.gen(function* () {
            const views = yield* SavedViewsRepository
            const current = yield* visibleSavedView(userId, id)
            if (current === null) {
                return yield* new SavedViewNotFoundError({ id })
            }
            yield* views.deleteById(id)
            return { deleted: true as const }
        })
    }

    listRecents(
        userId: string,
        limit: number | undefined
    ): ReturnType<SavedViewsServiceShape['listRecents']> {
        return Effect.gen(function* () {
            const shortcuts = yield* ResourceShortcutsRepository
            const records = yield* shortcuts.listRecents(
                userId,
                clampRecentLimit(limit)
            )
            return { items: records.map(toRecentResource) }
        })
    }

    recordRecent(
        userId: string,
        input: RecordRecentResourceRequest
    ): ReturnType<SavedViewsServiceShape['recordRecent']> {
        return Effect.gen(function* () {
            const shortcuts = yield* ResourceShortcutsRepository
            const shortcut = normalizeResourceShortcut(input)
            if (!shortcut.ok) {
                return yield* new ResourceShortcutInvalidError({
                    reason: shortcut.reason,
                })
            }
            const record = yield* shortcuts.upsertRecent(userId, shortcut.value)
            return toRecentResource(record)
        })
    }

    removeRecent(
        userId: string,
        id: string
    ): ReturnType<SavedViewsServiceShape['removeRecent']> {
        return Effect.gen(function* () {
            const shortcuts = yield* ResourceShortcutsRepository
            const removed = yield* shortcuts.deleteOwnRecent(userId, id)
            if (!removed) {
                return yield* new RecentResourceNotFoundError({ id })
            }
            return { deleted: true as const }
        })
    }

    listFavourites(
        userId: string
    ): ReturnType<SavedViewsServiceShape['listFavourites']> {
        return Effect.gen(function* () {
            const shortcuts = yield* ResourceShortcutsRepository
            const records = yield* shortcuts.listFavourites(userId)
            return { items: records.map(toFavouriteResource) }
        })
    }

    createFavourite(
        userId: string,
        input: FavouriteResourceRequest
    ): ReturnType<SavedViewsServiceShape['createFavourite']> {
        return Effect.gen(function* () {
            const shortcuts = yield* ResourceShortcutsRepository
            const shortcut = normalizeResourceShortcut(input)
            if (!shortcut.ok) {
                return yield* new ResourceShortcutInvalidError({
                    reason: shortcut.reason,
                })
            }
            const record = yield* shortcuts.upsertFavourite(
                userId,
                shortcut.value
            )
            return toFavouriteResource(record)
        })
    }

    removeFavourite(
        userId: string,
        id: string
    ): ReturnType<SavedViewsServiceShape['removeFavourite']> {
        return Effect.gen(function* () {
            const shortcuts = yield* ResourceShortcutsRepository
            const removed = yield* shortcuts.deleteOwnFavourite(userId, id)
            if (!removed) {
                return yield* new FavouriteResourceNotFoundError({ id })
            }
            return { deleted: true as const }
        })
    }

    toggleFavourite(
        userId: string,
        input: FavouriteResourceRequest
    ): ReturnType<SavedViewsServiceShape['toggleFavourite']> {
        return Effect.gen(function* () {
            const shortcuts = yield* ResourceShortcutsRepository
            const shortcut = normalizeResourceShortcut(input)
            if (!shortcut.ok) {
                return yield* new ResourceShortcutInvalidError({
                    reason: shortcut.reason,
                })
            }
            const outcome = yield* shortcuts.toggleFavourite(
                userId,
                shortcut.value
            )
            return {
                favourited: outcome.favourited,
                favourite:
                    outcome.favourite === null
                        ? null
                        : toFavouriteResource(outcome.favourite),
            }
        })
    }
}

export class SavedViewsService extends Context.Service<
    SavedViewsService,
    SavedViewsServiceShape
>()('bff/SavedViewsService') {
    static readonly live = SavedViewsServiceImpl
}
