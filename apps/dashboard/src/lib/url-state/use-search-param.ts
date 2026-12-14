'use client'

import { useSafeQueryParamStatesFromZod } from '@n0safe-labs/use-safe-query-param-states-from-zod'
import { useQueryStates } from 'nuqs'
import { useMemo } from 'react'

import {
    activeFiltersOf,
    clearFiltersOf,
    LIST_FILTER_KEYS,
    listQuerySchema,
    nextListQueryState,
    type ListActiveFilter,
    type ListQueryHistory,
    type ListQueryValues,
} from './search-params/list-query'
import {
    buildUrlStateParsers,
    expandResetPatch,
} from './search-params/nuqs-parsers'
import type {
    BuildSearchOptions,
    UrlSchema,
    UrlState,
} from './search-params/search-params'

export interface UseUrlStateOptions<
    S extends UrlSchema,
> extends BuildSearchOptions<S> {
    /**
     * History mode for `set`/`reset`. `'replace'` (the default, the historical behaviour)
     * keeps one history entry; `'push'` adds an entry per change so back/forward walks them.
     */
    history?: ListQueryHistory
}

export interface UrlStateApi<S extends UrlSchema> {
    /** Typed values, defaults filled in. */
    state: UrlState<S>
    /**
     * Change one or more params in ONE call. Replaces the history entry by default
     * (see `history`), keeps the scroll position. Defaults disappear from the URL;
     * `resetKeys` go back to their default when another param changes.
     */
    set: (patch: Partial<UrlState<S>>) => void
    /**
     * Remove every param in the schema (each key goes back to its default).
     *
     * Semantics change from the previous hand-rolled hook: `reset()` used to navigate to the
     * bare pathname, dropping ALL query params including ones outside the schema. It now goes
     * through nuqs (`setState(null)`), so only schema keys are cleared — params owned by other
     * hooks or features survive a reset. nuqs behaviour is authoritative here.
     */
    reset: () => void
}

/**
 * The filters, sort and page of a list, kept in the URL.
 *
 * Declare the schema ONCE at module level (it is read on every render), then:
 *
 * ```tsx
 * const LIST = { q: param.string(), status: param.oneOf(STATUSES, 'all'),
 *                sort: param.sort(), offset: param.int(0, { min: 0 }), limit: param.int(20, { min: 1, max: 100 }) }
 * const { state, set } = useUrlState(LIST, { resetKeys: ['offset'] })
 * <SearchInput value={state.q} onValueChange={(q) => set({ q })} debounceMs={250} />
 * ```
 * Needs a Suspense boundary above the page (the shell provides one) and the nuqs adapter
 * provider (`NuqsProvider`, mounted by `Providers`). There is no React store behind this:
 * the URL is the state, held by nuqs `useQueryStates` over parsers translated from the
 * `UrlParam` schema (`./nuqs-parsers`) — the wire formats are the DSL's, unchanged.
 */
export function useUrlState<S extends UrlSchema>(
    schema: S,
    options: UseUrlStateOptions<S> = {}
): UrlStateApi<S> {
    const { history = 'replace', resetKeys } = options
    // Parser identity matters to nuqs' internal caching, and schemas are module-level
    // constants at every call site, so memoise on the schema reference.
    const parsers = useMemo(() => buildUrlStateParsers(schema), [schema])
    const [rawState, setState] = useQueryStates(parsers, {
        history,
        // The historical hook navigated with `scroll: false`; nuqs defaults to it too,
        // but the equivalence is stated, not assumed.
        scroll: false,
    })
    // Inference bridge, not a runtime assertion: every parser carries its DSL default as
    // its nuqs default (except nullable-default params, whose value type already includes
    // `null`), so nuqs' `Values<KeyMap>` IS `UrlState<S>` at runtime. TypeScript cannot
    // reduce the conditional `UrlParamParser` branch over a still-generic `S`, so the
    // equivalence is stated here, once, in both directions (read state + write patch).
    const state = rawState as UrlState<S>

    return {
        state,
        set: (patch) => {
            // `expandResetPatch` strips `undefined` values ("leave as is") and adds the
            // `resetKeys` defaults; nuqs itself ignores `undefined`, but stripping here
            // is what keeps the reset rule's "explicitly set" check honest.
            void setState(
                expandResetPatch(schema, patch, resetKeys) as Parameters<
                    typeof setState
                >[0]
            )
        },
        reset: () => {
            void setState(null)
        },
    }
}

export interface ListQueryApi {
    /** Typed list-query values, defaults filled in. */
    state: ListQueryValues
    /** Alias of `state`, for callers that think in grammar values. */
    values: ListQueryValues
    /**
     * Apply a patch through `nextListQueryState`: page/view changes push a history entry,
     * filter/sort changes replace and reset the page to 1, a `sel`-only change replaces and
     * keeps the page.
     */
    set: (patch: Partial<ListQueryValues>) => void
    /** Zero every filter and return to page 1 (replace), preserving sort, view and selection. */
    clearFilters: () => void
    /** Non-empty filters in grammar order (`{ key, value }`). */
    activeFilters: ListActiveFilter[]
    /** Drop every grammar param (history-replacing). Non-grammar params are preserved. */
    reset: () => void
}

/**
 * Validate a list-query patch against the grammar Zod schema, keeping only the keys the
 * caller actually patched. `undefined` entries are stripped first ("leave as is" — a
 * `.default('')` field would otherwise turn `q: undefined` into a filter-clearing write),
 * unknown keys are dropped by the schema parse, and any validation failure (e.g. `page: 0`)
 * rejects the whole patch (`null` = no write).
 */
function validateListPatch(
    patch: Partial<ListQueryValues>
): Partial<ListQueryValues> | null {
    const stripped: Record<string, unknown> = {}
    for (const key of Object.keys(patch)) {
        const value = (patch as Record<string, unknown>)[key]
        if (value !== undefined) stripped[key] = value
    }
    if (Object.keys(stripped).length === 0) return null
    const parsed = listQuerySchema.partial().safeParse(stripped)
    if (!parsed.success) return null
    const data = parsed.data as Record<string, unknown>
    const validated: Partial<ListQueryValues> = {}
    for (const key of Object.keys(stripped)) {
        if (key in data && data[key] !== undefined) {
            ;(validated as Record<string, unknown>)[key] = data[key]
        }
    }
    return Object.keys(validated).length > 0 ? validated : null
}

/**
 * The shared list grammar (`./list-query`) as a hook, on
 * `@n0safe-labs/use-safe-query-param-states-from-zod` over `listQuerySchema`.
 *
 * Two writers, one per history mode — the archived pattern: most writes `replace` (filters,
 * sort, selection), page/view navigations `push`, so the back button walks pages and views
 * but not every keystroke in a filter. The read side is the replace writer's state; both
 * writers share the same parsers and URL keys, so nuqs keeps them in sync.
 *
 * The pure decisions stay pure and unit-tested (`nextListQueryState`, `clearFiltersOf`,
 * `activeFiltersOf`, `parseListQuery`); this hook only validates the patch, asks for the
 * decision, and forwards the patched keys (plus a decision-reset `page: 1`) to the writer
 * the decision picked. Needs a Suspense boundary above the page (the shell provides one)
 * and the nuqs adapter provider.
 */
export function useListQuery(): ListQueryApi {
    const [state, setReplace] = useSafeQueryParamStatesFromZod(
        listQuerySchema,
        {
            history: 'replace',
            scroll: false,
        }
    )
    const [, setPush] = useSafeQueryParamStatesFromZod(listQuerySchema, {
        history: 'push',
        scroll: false,
    })

    const set: ListQueryApi['set'] = (patch) => {
        const validated = validateListPatch(patch)
        if (!validated) return
        const decision = nextListQueryState(state, validated)
        // Forward only what this write is about: the patched keys, plus `page: 1` when
        // the decision reset the page. Writing the whole decision `values` would also
        // write untouched keys back (harmless for defaults, churn for everything else).
        const writePatch: Partial<ListQueryValues> = { ...validated }
        if (!('page' in writePatch) && decision.values.page !== state.page) {
            writePatch.page = decision.values.page
        }
        if (decision.history === 'push') setPush(writePatch)
        else setReplace(writePatch)
    }

    const clearFilters: ListQueryApi['clearFilters'] = () => {
        const cleared = clearFiltersOf(state)
        const patch: Partial<ListQueryValues> = {}
        for (const key of LIST_FILTER_KEYS) {
            if (cleared[key] !== state[key]) patch[key] = cleared[key]
        }
        if (cleared.page !== state.page) patch.page = cleared.page
        const validated = validateListPatch(patch)
        if (validated) setReplace(validated)
    }

    return {
        state,
        values: state,
        set,
        clearFilters,
        activeFilters: activeFiltersOf(state),
        reset: () => {
            setReplace(null)
        },
    }
}
