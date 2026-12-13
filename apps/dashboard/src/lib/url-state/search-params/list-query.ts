/**
 * The list-query grammar: the shared shape of a filterable list page in the URL.
 *
 * Pure and React-free. `listQueryParams` is the `param.*` schema used to parse it (never
 * throws: an invalid `page` falls back to 1, unlike the archived grammar that threw);
 * `listQuerySchema` is the equivalent Zod object for validating typed values at a boundary.
 *
 * Sort wire format here is `<key>` (ascending) or `<key>.desc` (descending) — deliberately
 * distinct from `param.sort`'s `id:asc` format. Keys must not contain dots.
 *
 * No ledger/inventory mode constants live here: no consumer needs them yet, and inventing
 * mode names ahead of a screen would be a second source of truth.
 */
import { z } from 'zod'

import {
    buildSearch,
    defineSearchSchema,
    param,
    readUrlState,
    type SearchParamsInput,
    type UrlParam,
} from './search-params'

export type ListSortDirection = 'asc' | 'desc'

export interface ListSort {
    key: string
    direction: ListSortDirection
}

/** `name` -> `{ key: 'name', direction: 'asc' }`; `name.desc` -> descending. Anything else is `null`. */
export function parseSort(raw: string | null | undefined): ListSort | null {
    if (!raw) return null
    let key = raw
    let direction: ListSortDirection = 'asc'
    if (raw.endsWith('.desc')) {
        key = raw.slice(0, -'.desc'.length)
        direction = 'desc'
    } else if (raw.endsWith('.asc')) {
        key = raw.slice(0, -'.asc'.length)
        direction = 'asc'
    }
    if (!key || key.includes('.')) return null
    return { key, direction }
}

/** Inverse of `parseSort`: ascending is the bare key, descending carries `.desc`; empty sort is `''`. */
export function formatSort(sort: ListSort | null | undefined): string {
    if (!sort?.key) return ''
    return sort.direction === 'desc' ? `${sort.key}.desc` : sort.key
}

/** The list sort as a `UrlParam<string>`: invalid wire values read as `''` (unsorted), never throw. */
const listSortParam: UrlParam<string> = {
    parse: (raw) => {
        const sort = parseSort(raw)
        return sort ? formatSort(sort) : ''
    },
    serialize: (value) => {
        const sort = parseSort(value)
        if (!sort) return null
        const encoded = formatSort(sort)
        return encoded === '' ? null : encoded
    },
}

export const listQueryParams = defineSearchSchema({
    q: param.string(),
    status: param.string(),
    env: param.string(),
    project: param.string(),
    service: param.string(),
    node: param.string(),
    group: param.string(),
    sort: listSortParam,
    view: param.string(),
    from: param.string(),
    to: param.string(),
    page: param.int(1, { min: 1 }),
    sel: param.list(),
})

/** Zod mirror of `listQueryParams`, for validating typed list-query values at a boundary. */
export const listQuerySchema = z.object({
    q: z.string().default(''),
    status: z.string().default(''),
    env: z.string().default(''),
    project: z.string().default(''),
    service: z.string().default(''),
    node: z.string().default(''),
    group: z.string().default(''),
    sort: z.string().default(''),
    view: z.string().default(''),
    from: z.string().default(''),
    to: z.string().default(''),
    page: z.number().int().min(1).default(1),
    sel: z.array(z.string()).default([]),
})

export type ListQueryValues = z.infer<typeof listQuerySchema>
export type ListQuery = ListQueryValues

/** Filter keys, in grammar order. `sort`, `view`, `page` and `sel` are not filters. */
export const LIST_FILTER_KEYS = [
    'q',
    'status',
    'env',
    'project',
    'service',
    'node',
    'group',
    'from',
    'to',
] as const

export type ListFilterKey = (typeof LIST_FILTER_KEYS)[number]

export interface ListActiveFilter {
    key: ListFilterKey
    value: string
}

/** Parse a search string / `URLSearchParams` into typed list-query values. Invalid `page` -> 1. */
export function parseListQuery(search: SearchParamsInput): ListQueryValues {
    return readUrlState(listQueryParams, search)
}

/**
 * Serialize values into a query string (no leading `?`), omitting defaults (`''`, page 1,
 * empty `sel`). `current` params outside the grammar are preserved when given.
 */
export function serializeListQuery(
    values: Partial<ListQueryValues>,
    current: string | URLSearchParams = ''
): string {
    return buildSearch(listQueryParams, current, values)
}

/** Non-empty filters in grammar order, as `{ key, value }` chips. */
export function activeFiltersOf(
    values: Readonly<Partial<ListQueryValues>>
): ListActiveFilter[] {
    const out: ListActiveFilter[] = []
    for (const key of LIST_FILTER_KEYS) {
        const value = values[key]
        if (value) out.push({ key, value })
    }
    return out
}

/** Zero every filter and return to page 1, preserving `sort`, `view`, `sel` (and any extra fields). */
export function clearFiltersOf<T extends ListQueryValues>(values: T): T {
    return {
        ...values,
        q: '',
        status: '',
        env: '',
        project: '',
        service: '',
        node: '',
        group: '',
        from: '',
        to: '',
        page: 1,
        sel: [...(values.sel ?? [])],
    }
}

export type ListQueryHistory = 'replace' | 'push'

export interface NextListQueryDecision {
    values: ListQueryValues
    history: ListQueryHistory
}

export type NextListQueryState = NextListQueryDecision

const PAGE_RESET_KEYS: readonly string[] = [...LIST_FILTER_KEYS, 'sort']

/**
 * The pure decision behind `useListQuery().set(patch)`:
 *
 * - a patch touching `page` or `view` is a navigation (`push`), so back/forward moves between
 *   pages and views;
 * - any other effective filter or sort change `replace`s and resets `page` to 1 (when paged
 *   beyond the first page), unless `page` is set explicitly in the same patch;
 * - a `sel`-only patch is a selection change: `replace`, page untouched;
 * - a patch that changes nothing effective leaves the page alone.
 */
export function nextListQueryState(
    current: ListQueryValues,
    patch: Partial<ListQueryValues>
): NextListQueryDecision {
    const applied: Record<string, unknown> = {}
    for (const key of Object.keys(patch)) {
        const value = (patch as Record<string, unknown>)[key]
        if (value !== undefined) applied[key] = value
    }
    const appliedKeys = Object.keys(applied)
    const touchesPageOrView = 'page' in applied || 'view' in applied
    const selOnly =
        appliedKeys.length > 0 && appliedKeys.every((key) => key === 'sel')
    const filterOrSortChanged = PAGE_RESET_KEYS.some(
        (key) =>
            key in applied && applied[key] !== current[key as ListFilterKey]
    )

    const values: ListQueryValues = {
        ...current,
        ...(applied as Partial<ListQueryValues>),
        sel: [...((applied.sel as string[] | undefined) ?? current.sel ?? [])],
    }
    if (
        !touchesPageOrView &&
        !selOnly &&
        filterOrSortChanged &&
        values.page > 1
    ) {
        values.page = 1
    }
    return { values, history: touchesPageOrView ? 'push' : 'replace' }
}
