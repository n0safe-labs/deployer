/**
 * Thin shim: the implementation now lives in `./query/search-params`. This file re-exports the
 * exact names it always exported (plus the new `parse*`/`serialize*` aliases), so every existing
 * `from '@/lib/url-state'` import keeps working unchanged. New code should import from
 * `@/lib/query` or `@/lib/query/search-params` directly.
 */
export {
    buildSearch,
    buildSearchParams,
    defineSearchSchema,
    param,
    parseSearchParams,
    parseWithSchema,
    readUrlState,
    serializeWithSchema,
    withSearch,
} from './query/search-params'
export type {
    BuildSearchOptions,
    SearchParamsInput,
    UrlParam,
    UrlSchema,
    UrlState,
} from './query/search-params'
