import { z } from 'zod'

/**
 * The one filter grammar (AUDIT §4.2, `wave-4/22-filters-search.md §3.1`).
 *
 * Every list reads and writes exactly these keys, with one meaning:
 * `q` is the only free text, every other key is an enum slug or an id, an
 * empty value means "unfiltered", `sort` is `<key>` or `<key>.desc`, `page`
 * is 1-based, `from`/`to` are inclusive ISO dates. `sel` is a selection, not
 * a filter.
 *
 * A list extends it with its own facets:
 *
 * ```ts
 * export const deploymentListQuery = listQuerySchema.extend({ ... })
 * ```
 */
export const listQuerySchema = z.object({
    q: z.string().default(''),
    status: z.string().default(''),
    env: z.string().default(''),
    project: z.string().default(''),
    service: z.string().default(''),
    node: z.string().default(''),
    group: z.string().default(''),
    sort: z.string().default(''),
    page: z.number().int().min(1).default(1),
    view: z.string().default(''),
    sel: z.array(z.string()).default([]),
    from: z.string().default(''),
    to: z.string().default(''),
})

export type ListQuery = z.infer<typeof listQuerySchema>

/** Keys that narrow the rows. `sort` and `sel` are deliberately absent. */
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
    'view',
] as const

export type ListFilterKey = (typeof LIST_FILTER_KEYS)[number]

/** Tabs and pages get a history entry; filters replace the current one. */
export const LIST_PUSH_KEYS = ['page', 'view'] as const

const FILTER_LABELS: Record<ListFilterKey, string> = {
    q: 'Search',
    status: 'Status',
    env: 'Environment',
    project: 'Project',
    service: 'Service',
    node: 'Node',
    group: 'Group',
    from: 'From',
    to: 'To',
    view: 'View',
}

export interface ActiveFilter {
    key: ListFilterKey
    /** Human label for the chip, e.g. `Status`. */
    label: string
    value: string
}

/**
 * Server-mode flag (`wave-3/40-fleet-scale.md §1`). A caller must know
 * whether `page` pages a server read or whether the snapshot is
 * authoritative and paging is meaningless.
 */
export type ListMode = 'ledger' | 'inventory'

export interface ListModeInfo {
    kind: ListMode
    /** `true` → `page` is sent to the API; `false` → the snapshot is rendered whole. */
    paged: boolean
    /** Where the total comes from. */
    total: 'api' | 'snapshot'
}

export const LIST_MODES: Record<ListMode, ListModeInfo> = {
    ledger: { kind: 'ledger', paged: true, total: 'api' },
    inventory: { kind: 'inventory', paged: false, total: 'snapshot' },
}

/** `sort` is one key: `<key>` sorts ascending, `<key>.desc` descending. */
export function formatSort(
    key: string,
    direction: 'asc' | 'desc' = 'asc'
): string {
    return direction === 'asc' ? key : `${key}.desc`
}

export function parseSort(
    sort: string
): { key: string; direction: 'asc' | 'desc' } | null {
    if (sort === '') return null
    const [key = '', direction] = sort.split('.')
    if (key === '') return null
    return { key, direction: direction === 'desc' ? 'desc' : 'asc' }
}

/** URL form of the grammar: defaults are absent, `sel` is comma-joined. */
export function serializeListQuery(
    params: Partial<ListQuery>
): URLSearchParams {
    const url = new URLSearchParams()
    const { sort, page, sel, ...filters } = params
    for (const [key, value] of Object.entries(filters)) {
        if (typeof value === 'string' && value !== '') url.set(key, value)
    }
    if (sort) url.set('sort', sort)
    if (page !== undefined && page !== 1) url.set('page', String(page))
    if (sel && sel.length > 0) url.set('sel', sel.join(','))
    return url
}

/** Inverse of `serializeListQuery`; throws on a value the grammar rejects. */
export function parseListQuery(search: string | URLSearchParams): ListQuery {
    const url =
        typeof search === 'string' ? new URLSearchParams(search) : search
    const page = url.get('page')
    return listQuerySchema.parse({
        q: url.get('q') ?? '',
        status: url.get('status') ?? '',
        env: url.get('env') ?? '',
        project: url.get('project') ?? '',
        service: url.get('service') ?? '',
        node: url.get('node') ?? '',
        group: url.get('group') ?? '',
        sort: url.get('sort') ?? '',
        page: page === null ? 1 : Number(page),
        view: url.get('view') ?? '',
        sel: url.get('sel')?.split(',').filter(Boolean) ?? [],
        from: url.get('from') ?? '',
        to: url.get('to') ?? '',
    })
}

/**
 * Keep only the keys a partial write named. `schema.partial()` still fills
 * defaults for absent keys, and sending those would reset filters the caller
 * never touched (the failure AUDIT F2 describes for saved views).
 */
export function pickPatchedKeys(
    keys: readonly string[],
    values: Record<string, unknown>
): Record<string, unknown> {
    const picked: Record<string, unknown> = {}
    for (const key of keys) picked[key] = values[key]
    return picked
}

/** One chip per active filter, in grammar order. */
export function activeFiltersOf(params: ListQuery): ActiveFilter[] {
    const active: ActiveFilter[] = []
    for (const key of LIST_FILTER_KEYS) {
        const value = params[key]
        if (value === '') continue
        active.push({ key, label: FILTER_LABELS[key], value })
    }
    return active
}

/**
 * Clear all filters without touching `sort` (AUDIT F14: clearing a status
 * filter must not reorder the table). `sel` stays because it is a selection.
 */
export function clearFiltersOf(params: ListQuery): ListQuery {
    return {
        ...params,
        q: '',
        status: '',
        env: '',
        project: '',
        service: '',
        node: '',
        group: '',
        from: '',
        to: '',
        view: '',
        page: 1,
    }
}
