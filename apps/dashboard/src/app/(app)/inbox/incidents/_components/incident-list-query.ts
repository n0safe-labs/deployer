/**
 * The incident list's URL filter language, mapped to the server's query.
 *
 * Pure and clock-injected so the mapping is testable without a browser: `since` is
 * derived from the preset at read time and the server still applies its own row cap.
 */
export const INCIDENT_WINDOWS = ['7d', '30d', '90d', 'all'] as const
export type IncidentWindow = (typeof INCIDENT_WINDOWS)[number]

export const INCIDENT_WINDOW_LABELS: Record<IncidentWindow, string> = {
    '7d': 'Last 7 days',
    '30d': 'Last 30 days',
    '90d': 'Last 90 days',
    all: 'All retained history',
}

const DAY_MS = 24 * 60 * 60 * 1000

/** The window start. `all` asks from the epoch; the server's row cap still applies. */
export function sinceForWindow(
    window: IncidentWindow,
    now: Date = new Date()
): string {
    if (window === 'all') return new Date(0).toISOString()
    const days = window === '7d' ? 7 : window === '30d' ? 30 : 90
    return new Date(now.getTime() - days * DAY_MS).toISOString()
}

export interface IncidentFilterState {
    readonly state: 'all' | 'open' | 'resolved'
    readonly severity: 'all' | 'blocking' | 'action'
    readonly service: string
    readonly window: IncidentWindow
}

export interface IncidentListQuery {
    readonly state?: 'open' | 'resolved'
    readonly severity?: 'blocking' | 'action'
    readonly serviceId?: string
    readonly since: string
}

/** The `sort` param's shape (`<id>:<direction>`), as `param.sort` parses it. */
export interface IncidentSort {
    readonly id: string
    readonly direction: 'asc' | 'desc'
}

/** The columns the server can sort by, in the URL's own ids. */
export const INCIDENT_SORT_IDS = ['openedAt', 'severity', 'state'] as const
export type IncidentSortId = (typeof INCIDENT_SORT_IDS)[number]

export interface IncidentSortQuery {
    readonly sortBy: IncidentSortId
    readonly sortDirection: 'asc' | 'desc'
}

/**
 * The URL sort mapped to the server's keys. Only `openedAt`, `severity` and `state` are
 * server-sortable; any other id (or no sort) reads the ledger's default order.
 */
export function incidentSortQuery(
    sort: IncidentSort | null
): IncidentSortQuery {
    const sortBy = INCIDENT_SORT_IDS.find((id) => id === sort?.id)
    return sortBy === undefined || sort === null
        ? { sortBy: 'openedAt', sortDirection: 'desc' }
        : { sortBy, sortDirection: sort.direction }
}

/**
 * The filters the server understands. `all` means "omit this dimension"; the service
 * picker is a real service id, and the window is always explicit so the server cannot
 * silently fall back to its 30-day default when the operator asked for another range.
 */
export function incidentListQuery(
    state: IncidentFilterState,
    now: Date = new Date()
): IncidentListQuery {
    return {
        ...(state.state === 'all' ? {} : { state: state.state }),
        ...(state.severity === 'all' ? {} : { severity: state.severity }),
        ...(state.service === '' ? {} : { serviceId: state.service }),
        since: sinceForWindow(state.window, now),
    }
}
