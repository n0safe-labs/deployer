'use client'

import { usePathname, useRouter, useSearchParams } from 'next/navigation'

import {
    buildSearch,
    readUrlState,
    withSearch,
    type BuildSearchOptions,
    type UrlSchema,
    type UrlState,
} from './url-state'

export interface UrlStateApi<S extends UrlSchema> {
    /** Typed values, defaults filled in. */
    state: UrlState<S>
    /**
     * Change one or more params in ONE call (separate calls in the same tick overwrite each
     * other). Replaces the history entry, keeps the scroll position. Defaults disappear from the
     * URL; `resetKeys` go back to their default when another param changes.
     */
    set: (patch: Partial<UrlState<S>>) => void
    /** Drop every param in the schema (and any other query param). */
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
 * Needs a Suspense boundary above the page (the shell provides one).
 */
export function useUrlState<S extends UrlSchema>(
    schema: S,
    options: BuildSearchOptions<S> = {}
): UrlStateApi<S> {
    const router = useRouter()
    const pathname = usePathname()
    const searchParams = useSearchParams()

    return {
        state: readUrlState(schema, searchParams),
        set: (patch) => {
            const search = buildSearch(
                schema,
                searchParams.toString(),
                patch,
                options
            )
            router.replace(withSearch(pathname, search), { scroll: false })
        },
        reset: () => {
            router.replace(pathname, { scroll: false })
        },
    }
}
