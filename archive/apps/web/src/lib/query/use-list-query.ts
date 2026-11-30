import { useCallback, useMemo } from 'react'

import { useSafeQueryParamStatesFromZod } from '@n0safe-labs/use-safe-query-param-states-from-zod'

import {
    activeFiltersOf,
    LIST_FILTER_KEYS,
    LIST_MODES,
    pickPatchedKeys,
    type ActiveFilter,
    type ListMode,
    type ListModeInfo,
    type ListQuery,
} from './grammar'

import type { z } from 'zod'

type AnyListSchema = z.ZodObject<z.ZodRawShape>

export interface UseListQueryOptions {
    /** `ledger` → server-paged read; `inventory` → the snapshot is authoritative. */
    mode: ListMode
}

export interface UseListQueryResult<P extends ListQuery = ListQuery> {
    /** The URL, validated by the list's schema (grammar + that list's facets). */
    params: P
    /**
     * Filters write with `replace`; `page` and a *selected* view write with
     * `push`. Changing a filter from page > 1 returns to page 1 in the same
     * write. Clearing the view (`view: ''`) is a filter write, not a
     * navigation, so it does not add a history entry of its own.
     */
    set: (patch: Partial<P>) => void
    /** Every key back to its default. */
    reset: () => void
    /** Drops filters and the saved view, keeps `sort` and `sel`, returns to page 1. */
    clearFilters: () => void
    activeFilters: readonly ActiveFilter[]
    mode: ListModeInfo
}

/**
 * The one URL owner for a list (`wave-4/22-filters-search.md §3.2`).
 *
 * `schema` is `listQuerySchema.extend({ … })`; the extras become typed
 * params. The URL is the only state: no localStorage, no `useState`, no
 * `useSearchParams` above this hook.
 */
export function useListQuery<S extends AnyListSchema>(
    schema: S,
    options: UseListQueryOptions
): UseListQueryResult<z.infer<S> & ListQuery> {
    const [raw, setReplace] = useSafeQueryParamStatesFromZod(schema, {
        history: 'replace',
    })
    // Same parsers, different history mode: a page or tab change is a
    // navigation the back button should walk, a filter change is not.
    const [, setPush] = useSafeQueryParamStatesFromZod(schema, {
        history: 'push',
    })

    // The schema carries the grammar keys (`listQuerySchema.extend`), so the
    // intersection describes the value the URL already produced.
    const params = raw as z.infer<S> & ListQuery

    /** Validates the write through the schema, so an extra facet is not lost. */
    const write = useCallback(
        (next: Record<string, unknown>) => {
            const parsed = schema.partial().safeParse(next)
            if (!parsed.success) return
            // Only the keys this write named: `partial()` fills the rest with
            // defaults, which would reset filters nobody touched.
            const patch = pickPatchedKeys(Object.keys(next), parsed.data)
            setReplace(patch as Partial<z.infer<S>>)
        },
        [schema, setReplace]
    )

    const set = useCallback(
        (patch: Partial<z.infer<S> & ListQuery>) => {
            const keys = Object.keys(patch)
            if (keys.length === 0) return
            const isNavigation =
                'page' in patch ||
                ('view' in patch &&
                    patch.view !== '' &&
                    patch.view !== undefined)
            if (isNavigation) {
                setPush(patch)
                return
            }
            // `sel` is a selection, not a filter: checking a row on page 3 must
            // not throw the reader back to page 1.
            const keepsPage = keys.every((key) => key === 'sel')
            write(
                keepsPage || params.page === 1
                    ? patch
                    : { ...patch, page: 1 }
            )
        },
        [params.page, setPush, write]
    )

    const reset = useCallback(() => {
        setReplace(null)
    }, [setReplace])

    const clearFilters = useCallback(() => {
        const next: Record<string, unknown> = { ...params, page: 1 }
        for (const key of LIST_FILTER_KEYS) next[key] = ''
        write(next)
    }, [params, write])

    const activeFilters = useMemo(() => activeFiltersOf(params), [params])

    return {
        params,
        set,
        reset,
        clearFilters,
        activeFilters,
        mode: LIST_MODES[options.mode],
    }
}
