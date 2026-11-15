import type { ViewState } from '@/components/dashboard/persisted-state'

import type {
    DeploymentSort,
    StatusFilter,
} from '../../projects/_utils/deployment-list'

/**
 * Deployment list view state (WEB-096).
 *
 * The same shape is reused by every list page: `filters` (persisted search /
 * sort / status …), `columns` (visible column keys, empty = all) and
 * `favourites` (starred deployment ids). Values come back from localStorage as
 * plain strings, so each union is re-validated here instead of cast.
 *
 * Other lists are deliberately not wired yet: services, containers, nodes,
 * projects and the project deployments tab still hold their filters in
 * component state. Porting one is: declare a constants + validator module like
 * this one, then swap `useState` for `usePersistedViewState` (scope = the list
 * name, userId = `session.user.id`).
 *
 * ponytail: one stored filter set per list, no named presets — add a `presets`
 * map to `ViewState` when people ask to switch between saved views.
 * ponytail: favourites drive a "Starred" filter, they do not pin rows to the
 * top — add a sort mode once a list routinely exceeds one screen.
 */

export const DEPLOYMENT_COLUMNS = [
    'service',
    'status',
    'environment',
    'started',
    'duration',
    'initiatedBy',
    'deployment',
] as const

export type DeploymentColumn = (typeof DEPLOYMENT_COLUMNS)[number]

export const DEPLOYMENT_COLUMN_LABELS: Record<DeploymentColumn, string> = {
    service: 'Service',
    status: 'Status',
    environment: 'Environment',
    started: 'Started',
    duration: 'Duration',
    initiatedBy: 'Initiated by',
    deployment: 'Deployment',
}

const STATUS_FILTERS: readonly StatusFilter[] = [
    'all',
    'in-progress',
    'success',
    'failed',
    'cancelled',
]

const SORTS: readonly DeploymentSort[] = [
    'newest',
    'oldest',
    'service',
    'status',
    'environment',
]

/** Module-level constant: `usePersistedViewState` uses it as server snapshot. */
export const DEPLOYMENT_VIEW_DEFAULTS: ViewState = {
    filters: {
        search: '',
        status: 'all',
        environment: 'all',
        sort: 'newest',
        favouritesOnly: 'false',
    },
    columns: [],
    favourites: [],
}

export interface DeploymentViewFilters {
    search: string
    status: StatusFilter
    environment: string
    sort: DeploymentSort
    favouritesOnly: boolean
}

/** Stored strings → the unions `filterDeployments`/`sortDeployments` expect. */
export function deploymentViewFilters(view: ViewState): DeploymentViewFilters {
    const { search, status, environment, sort, favouritesOnly } = view.filters
    return {
        search: search ?? '',
        status: STATUS_FILTERS.find((value) => value === status) ?? 'all',
        environment: environment ?? 'all',
        sort: SORTS.find((value) => value === sort) ?? 'newest',
        favouritesOnly: favouritesOnly === 'true',
    }
}

/** Unknown/empty column selections show every column. */
export function visibleDeploymentColumns(
    view: ViewState
): readonly DeploymentColumn[] {
    const chosen = DEPLOYMENT_COLUMNS.filter((column) =>
        view.columns.includes(column)
    )
    return chosen.length > 0 ? chosen : DEPLOYMENT_COLUMNS
}

/** True when anything differs from the shipped defaults (drives "Reset view"). */
export function isDeploymentViewCustomized(view: ViewState): boolean {
    const current = deploymentViewFilters(view)
    const defaults = deploymentViewFilters(DEPLOYMENT_VIEW_DEFAULTS)
    return (
        view.columns.length > 0 ||
        view.favourites.length > 0 ||
        current.search !== defaults.search ||
        current.status !== defaults.status ||
        current.environment !== defaults.environment ||
        current.sort !== defaults.sort ||
        current.favouritesOnly !== defaults.favouritesOnly
    )
}
