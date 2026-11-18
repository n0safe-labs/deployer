import { z } from 'zod'

import { listQuerySchema } from '@/lib/query'

export const LOGS_TAB_VALUES = ['output', 'events'] as const
export type LogsTab = (typeof LOGS_TAB_VALUES)[number]

/** `tab` is a navigation: it pushes history, filters replace it. */
export const serviceLogsTabSchema = z.object({
    tab: z.enum(LOGS_TAB_VALUES).default('output'),
})

/**
 * URL state of the Logs route (`wave-4/22-filters-search.md` F16).
 *
 * Grammar keys carry the shared facts (`q` is the one free text). This route
 * adds only the facts it actually reads:
 * - `source` — the stream a pane shows: `container`/`deployment` on Output,
 *   `replica`/`deployment`/`mesh` on Events. Empty means the pane default.
 * - `container` — the replica id the Output pane streams from.
 * - `replicaId` — the replica name the Events rows are narrowed to.
 * - `replica` — the Events replica list's name filter.
 * - `replicas` — the comma-joined replica selection an inbound link preselects
 *   (a selection, not a filter; `23` owns multi-select).
 */
export const serviceLogsQuerySchema = listQuerySchema.extend({
    source: z
        .enum(['', 'container', 'deployment', 'replica', 'mesh'])
        .default(''),
    container: z.string().default(''),
    replicaId: z.string().default(''),
    replica: z.string().default(''),
    replicas: z.string().default(''),
})

export type ServiceLogsQuery = z.infer<typeof serviceLogsQuerySchema>

/** The events pane's source facet, with `all` as the unfiltered default. */
export function eventSource(
    value: string
): 'all' | 'replica' | 'deployment' | 'mesh' {
    return value === 'replica' || value === 'deployment' || value === 'mesh'
        ? value
        : 'all'
}

type EventSourceValue = 'replica' | 'deployment' | 'mesh'

/** A `<select>` value → the URL form; anything else clears the filter. */
export function eventSourceParam(value: string): '' | EventSourceValue {
    return value === 'replica' || value === 'deployment' || value === 'mesh'
        ? value
        : ''
}

export function replicaSelection(raw: string): readonly string[] {
    return raw
        .split(',')
        .map((name) => name.trim())
        .filter((name) => name.length > 0)
}
