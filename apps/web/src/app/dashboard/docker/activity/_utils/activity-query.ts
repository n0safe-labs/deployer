/**
 * The activity route's URL contract and the only place its list input is
 * derived, so the server prefetch and the client read share one query key.
 *
 * Every declared key is read by the view (AUDIT §4.1). `severity` and `status`
 * stay two keys because the contract has two fields, but the toolbar writes
 * only one of them at a time: one control, no double-encoding (defect 12).
 */
import { z } from 'zod'

import { formatSort, parseSort } from '@/lib/query/grammar'

export const ACTIVITY_PAGE_SIZE = 100
export const ACTIVITY_SORT_KEY = 'occurredAt'

const KIND_VALUES = [
    '',
    'container',
    'image',
    'network',
    'volume',
    'swarm',
    'other',
] as const
const SEVERITY_VALUES = ['', 'info', 'warning', 'error'] as const
const STATUS_VALUES = [
    '',
    'queued',
    'running',
    'completed',
    'error',
    'info',
] as const

export const ACTIVITY_QUERY_SCHEMA = z.object({
    q: z.string().default(''),
    kind: z.enum(KIND_VALUES).default(''),
    severity: z.enum(SEVERITY_VALUES).default(''),
    status: z.enum(STATUS_VALUES).default(''),
    event: z.string().default(''),
    sort: z.string().default(''),
    page: z.number().int().min(1).default(1),
})

export type ActivityQuery = z.infer<typeof ACTIVITY_QUERY_SCHEMA>
export type ActivitySortDirection = 'asc' | 'desc'

/** `''` and any key that is not `occurredAt` mean "newest first". */
export function activitySortDirection(sort: string): ActivitySortDirection {
    const parsed = parseSort(sort)
    return parsed?.key === ACTIVITY_SORT_KEY ? parsed.direction : 'desc'
}

/** The grammar's `<key>` / `<key>.desc` form, so `?sort=` round-trips. */
export function activitySortParam(direction: ActivitySortDirection): string {
    return formatSort(ACTIVITY_SORT_KEY, direction)
}

/** Input for the list read; must stay identical on the server and the client. */
export function activityListInput(
    page: number,
    direction: ActivitySortDirection
) {
    return {
        // Flat paging + sorting, exactly as `ComputeInputSchema` builds it: the
        // builder folds pagination/sorting into the one `query` object.
        query: {
            limit: ACTIVITY_PAGE_SIZE,
            offset: (Math.max(1, page) - 1) * ACTIVITY_PAGE_SIZE,
            // `as const` keeps the key a literal: the contract's sorting enum is
            // closed, and a widened `string` is not assignable to it.
            sortBy: ACTIVITY_SORT_KEY,
            sortDirection: direction,
        },
    } as const
}
