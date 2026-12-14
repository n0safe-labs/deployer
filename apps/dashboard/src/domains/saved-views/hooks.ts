'use client'

import {
    keepPreviousData,
    useMutation,
    useQueryClient,
} from '@tanstack/react-query'

import type {
    CreateSavedViewRequest,
    FavouriteResourceRequest,
    FavouriteToggleResult,
    RecordRecentResourceRequest,
    SavedViewScreen,
    UpdateSavedViewRequest,
} from '@deployer/bff-contracts/modules/saved-views'

import { wrapWithInvalidations } from '@/lib/query/invalidation/invalidation'
import { useQuery } from '@/lib/query/tanstack'
import { useMutationToast } from '@/lib/query/use-mutation-toast'

import { savedViewsEndpoints } from './endpoints'
import { savedViewsInvalidations } from './invalidations'

/**
 * Saved views, optionally narrowed to one screen and one project
 * (`GET /saved-views?screen=&projectId=`). The screen is the narrowing
 * every filter bar does; `projectId` is passed only when the screen
 * knows a project context. A durable read: refreshed on open and after
 * a write, `keepPreviousData` so renaming never blanks the menu.
 */
export function useSavedViews(input: {
    screen?: SavedViewScreen
    projectId?: string | null
    enabled?: boolean
}) {
    return useQuery({
        ...savedViewsEndpoints.list.queryOptions({
            input: {
                query: {
                    ...(input.screen === undefined
                        ? {}
                        : { screen: input.screen }),
                    ...(input.projectId === undefined ||
                    input.projectId === null
                        ? {}
                        : { projectId: input.projectId }),
                },
            },
        }),
        enabled: input.enabled ?? true,
        placeholderData: keepPreviousData,
    })
}

/** Save the current filter set under a name (`POST /saved-views`, idempotent per name). */
export function useCreateSavedView(onSaved?: () => void) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        savedViewsEndpoints,
        savedViewsInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.create.mutationOptions({
            onSuccess: () => {
                onSaved?.()
            },
        }),
        label: 'Save view',
        success: 'View saved',
    })
}

/** Rename a saved view, or replace its filters (`PATCH /saved-views/{id}`). */
export function useUpdateSavedView(onSaved?: () => void) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        savedViewsEndpoints,
        savedViewsInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.update.mutationOptions({
            onSuccess: () => {
                onSaved?.()
            },
        }),
        label: 'Save view',
        success: 'View saved',
    })
}

/** Remove a saved view (`DELETE /saved-views/{id}`), then refresh the list. */
export function useDeleteSavedView(onRemoved?: () => void) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        savedViewsEndpoints,
        savedViewsInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.remove.mutationOptions({
            onSuccess: () => {
                onRemoved?.()
            },
        }),
        label: 'Remove view',
        success: 'View removed',
    })
}

// ── Recents ───────────────────────────────────────────────────────────────────

/** The caller's recently opened resources, newest first (`GET /recent-resources`). */
export function useRecentResources(options: { enabled?: boolean } = {}) {
    return useQuery({
        ...savedViewsEndpoints.listRecents.queryOptions({
            input: { query: {} },
        }),
        enabled: options.enabled ?? true,
        placeholderData: keepPreviousData,
    })
}

/**
 * Record an opening (`POST /recent-resources`). Deliberately a bare
 * mutation with no toast (the `useDiagnoseRelease` precedent): the
 * palette fires it on selection and navigation must never wait on, or
 * be scolded by, the bookkeeping write. The success still invalidates
 * the recents read, so the Board and the palette's empty state re-read.
 */
export function useRecordRecentResource() {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        savedViewsEndpoints,
        savedViewsInvalidations,
        qc
    )
    return useMutation({
        mutationFn: (input: RecordRecentResourceRequest) =>
            savedViewsEndpoints.recordRecent.call(input),
        onSuccess: enhanced.recordRecent.withInvalidationOnSuccess(
            () => undefined
        ),
        onError: () => undefined,
    })
}

// ── Favourites ────────────────────────────────────────────────────────────────

/** The caller's favourite resources (`GET /favourite-resources`). */
export function useFavouriteResources(options: { enabled?: boolean } = {}) {
    return useQuery({
        // The empty query object maps to `never` in oRPC's generated
        // input type; the cast states the one input this read takes.
        ...savedViewsEndpoints.listFavourites.queryOptions({
            input: { query: {} } as never,
        }),
        enabled: options.enabled ?? true,
        placeholderData: keepPreviousData,
    })
}

/** Favourite one resource (`POST /favourite-resources`). */
export function useCreateFavouriteResource(onSaved?: () => void) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        savedViewsEndpoints,
        savedViewsInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.createFavourite.mutationOptions({
            onSuccess: () => {
                onSaved?.()
            },
        }),
        label: 'Favourite',
        success: 'Added to favourites',
    })
}

/** Un-favourite by the favourite row's own id (`DELETE /favourite-resources/{id}`). */
export function useDeleteFavouriteResource(onRemoved?: () => void) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        savedViewsEndpoints,
        savedViewsInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.removeFavourite.mutationOptions({
            onSuccess: () => {
                onRemoved?.()
            },
        }),
        label: 'Remove favourite',
        success: 'Removed from favourites',
    })
}

/**
 * Pin or unpin in one call (`POST /favourite-resources/toggle`): the
 * Board's star needs exactly this, and the server answers which side
 * it landed on rather than the client guessing from its cached list.
 */
export function useToggleFavouriteResource(onToggled?: () => void) {
    const qc = useQueryClient()
    const enhanced = wrapWithInvalidations(
        savedViewsEndpoints,
        savedViewsInvalidations,
        qc
    )
    return useMutationToast({
        ...enhanced.toggleFavourite.mutationOptions({
            onSuccess: () => {
                onToggled?.()
            },
        }),
        label: 'Favourite',
        success: (result: FavouriteToggleResult) =>
            result.favourited
                ? 'Added to favourites'
                : 'Removed from favourites',
    })
}

export type {
    CreateSavedViewRequest,
    FavouriteResourceRequest,
    RecordRecentResourceRequest,
    UpdateSavedViewRequest,
}

// ── Plain client functions ────────────────────────────────────────────────────

/**
 * The same calls without TanStack, for surfaces that own their fetching
 * (the command palette holds ephemeral local state and must not need a
 * QueryClient to render): each is a thin delegate to the endpoint leaf,
 * with an optional abort signal threaded through to the oRPC client.
 */
export function listSavedViews(input: {
    screen?: SavedViewScreen
    projectId?: string | null
    signal?: AbortSignal
}) {
    return savedViewsEndpoints.list.call(
        {
            query: {
                ...(input.screen === undefined ? {} : { screen: input.screen }),
                ...(input.projectId === undefined || input.projectId === null
                    ? {}
                    : { projectId: input.projectId }),
            },
        },
        input.signal === undefined ? undefined : { signal: input.signal }
    )
}

export function createSavedView(
    request: CreateSavedViewRequest,
    options?: { signal?: AbortSignal }
) {
    return savedViewsEndpoints.create.call(
        request,
        options?.signal === undefined ? undefined : { signal: options.signal }
    )
}

export function updateSavedView(
    id: string,
    request: UpdateSavedViewRequest,
    options?: { signal?: AbortSignal }
) {
    return savedViewsEndpoints.update.call(
        { params: { id }, body: request },
        options?.signal === undefined ? undefined : { signal: options.signal }
    )
}

export function deleteSavedView(
    id: string,
    options?: { signal?: AbortSignal }
) {
    return savedViewsEndpoints.remove.call(
        { params: { id } },
        options?.signal === undefined ? undefined : { signal: options.signal }
    )
}

export function listRecentResources(options?: { signal?: AbortSignal }) {
    return savedViewsEndpoints.listRecents.call(
        { query: {} },
        options?.signal === undefined ? undefined : { signal: options.signal }
    )
}

export function recordRecentResource(
    request: RecordRecentResourceRequest,
    options?: { signal?: AbortSignal }
) {
    return savedViewsEndpoints.recordRecent.call(
        request,
        options?.signal === undefined ? undefined : { signal: options.signal }
    )
}

export function listFavouriteResources(options?: { signal?: AbortSignal }) {
    return savedViewsEndpoints.listFavourites.call(
        { query: {} } as never,
        options?.signal === undefined ? undefined : { signal: options.signal }
    )
}

export function createFavouriteResource(
    request: FavouriteResourceRequest,
    options?: { signal?: AbortSignal }
) {
    return savedViewsEndpoints.createFavourite.call(
        request,
        options?.signal === undefined ? undefined : { signal: options.signal }
    )
}

export function deleteFavouriteResource(
    id: string,
    options?: { signal?: AbortSignal }
) {
    return savedViewsEndpoints.removeFavourite.call(
        { params: { id } },
        options?.signal === undefined ? undefined : { signal: options.signal }
    )
}
