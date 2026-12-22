/**
 * The cross-project services list, as pure functions.
 *
 * The server owns the list: `services.list` filters, sorts, counts and pages with the project
 * service's own grammar. The screen keeps its query in the URL and maps it to that grammar in
 * `servicesListQuery`; nothing here filters a whole catalog in the browser.
 */

export interface ServiceReleaseRef {
    id: string
    status: string
    createdAt: string
}

export interface ServiceHealthRef {
    status: 'healthy' | 'unhealthy' | 'unknown' | 'starting'
    checkedAt: string
}

export interface ServiceDependencyCount {
    declared: number
    required: number
}

/**
 * One service the table renders: a `services.list` row plus what the tree knows about it.
 *
 * The archived flag of the project behind a service is NOT in that row, so it is not on the
 * entry: the list cannot draw an Archived badge or stop a bulk resume/redeploy for it.
 */
export interface ServiceEntry {
    /** `<project id>/<service id>`: unique across projects, used as the table row id. */
    key: string
    id: string
    name: string
    description: string | null
    /** The platform project behind the service's group; '' when the tree does not know it. */
    projectId: string
    /** The name of the top group of its chain; '' when the tree does not know it. */
    projectName: string
    type: string
    providerId: string
    active: boolean
    /** H07: persisted draft rows never take bulk lifecycle actions. */
    state?: 'active' | 'draft'
    port: number | null
    updatedAt: string
    latestRelease: ServiceReleaseRef | null
}

export function serviceKey(projectId: string, serviceId: string): string {
    return `${projectId}/${serviceId}`
}

// ── filter vocabulary ───────────────────────────────────────────────────────

/**
 * The state filter. `failed` is gone on purpose: a failed latest release is a RELEASE fact,
 * and the project service's list cannot filter on it. Keeping the option would have filtered
 * the rows of one page while `meta.total` counted another. A saved view holding `failed`
 * still parses (the value simply falls back to `all`).
 */
export const STATUS_FILTERS = ['all', 'active', 'paused'] as const
export type StatusFilter = (typeof STATUS_FILTERS)[number]

/** The release states that mean "work is in flight". */
const IN_FLIGHT = new Set(['pending', 'queued', 'building', 'deploying'])

export function isInFlight(status: string | undefined): boolean {
    return status !== undefined && IN_FLIGHT.has(status)
}

/** The distinct service types present, sorted; `ensure` is kept even when absent, so a
 *  selected kind that is not on the current page stays clearable. */
export function distinctKinds(
    entries: readonly { type: string }[],
    ensure = ''
): string[] {
    const kinds = new Set(entries.map((entry) => entry.type))
    if (ensure !== '') kinds.add(ensure)
    return [...kinds].sort((a, b) => a.localeCompare(b))
}

// ── sort ─────────────────────────────────────────────────────────────────────

export interface ServiceSort {
    id: string
    direction: 'asc' | 'desc'
}

/** Maps the old `project` sort id to `where`, so saved views and links made before keep their id. */
export function normalizeSort(sort: ServiceSort | null): ServiceSort | null {
    return sort !== null && sort.id === 'project'
        ? { ...sort, id: 'where' }
        : sort
}

/**
 * The columns the server can sort by, mapped to the field the list contract sorts by. `deployed`
 * sorts by the service row's `updatedAt`; the latest release's time is not sortable server-side.
 */
const SERVER_SORT = {
    name: 'name',
    kind: 'type',
    deployed: 'updatedAt',
} as const

export type ServerSortId = keyof typeof SERVER_SORT

/** True for a column the server can sort by; the table only marks those sortable. */
export function isServerSortColumn(id: string): id is ServerSortId {
    return id === 'name' || id === 'kind' || id === 'deployed'
}

// ── the server list query ───────────────────────────────────────────────────

/**
 * The slice of the `services.list` query this screen sends (the project service's own
 * filter/sort/page grammar; the contract derives it from schemas that widen to `unknown`,
 * so it is spelled out here and checked at the call site in `hooks.ts`).
 */
export interface ServicesListQuery {
    limit: number
    offset: number
    sortBy: 'createdAt' | 'name' | 'type' | 'updatedAt'
    sortDirection: 'asc' | 'desc'
    filter?: {
        id?: { operator: 'in'; value: string[] }
        name?: { operator: 'ilike'; value: string }
        type?: { operator: 'eq'; value: FilterableKind }
        isActive?: { operator: 'eq'; value: boolean }
    }
}

/** The service types the list's `type` filter accepts (the project service's enum). */
const FILTERABLE_KINDS = [
    'application',
    'compose',
    'sub-services',
    'database',
    'static',
    'worker',
    'kubernetes',
    'nomad',
] as const

type FilterableKind = (typeof FILTERABLE_KINDS)[number]

/**
 * The most ids one `in` filter may carry. Above it the screen shows a notice and asks to
 * narrow the group instead of filtering part of the subtree, which would make the total lie.
 */
export const MAX_UNDER_IDS = 500

export type ServicesListPage =
    | { kind: 'query'; query: ServicesListQuery }
    /** The selected group resolves and holds no service: the screen says so, the server is not called. */
    | { kind: 'empty-group' }
    /** The group subtree is wider than one `in` filter: ask to narrow instead of sending a partial list. */
    | { kind: 'group-too-large'; count: number }

/**
 * The list's URL state → the server list query.
 *
 * SEARCH IS NAME-ONLY: the old browser filter matched a service's name, its project's name and
 * its type. `services.list` filters the service's own `name`; the type filter already exists as
 * `kind`, and a project name is no longer searched.
 *
 * STATUS: `active`/`paused` map to `isActive`. `failed` is not offered (see `STATUS_FILTERS`).
 *
 * GROUP: `underIds` is the group subtree the caller resolved from the tree (services in the
 * group or below). `null` means "no group filter": no group selected, or the tree is not ready —
 * today's behaviour, with no invented ids. An empty subtree is its own result: the server has
 * nothing to answer and must not be asked.
 *
 * SORT: the URL wire stays `<id>:<direction>`. Only `name`/`kind`/`deployed` are server-sortable;
 * any other id (`where`, `project`, `status`, `release`) maps to the default `name asc`, and the
 * table no longer marks those columns sortable.
 */
export function servicesListQuery(input: {
    q: string
    kind: string
    status: StatusFilter
    underIds: readonly string[] | null
    sort: ServiceSort | null
    offset: number
    limit: number
}): ServicesListPage {
    if (input.underIds !== null) {
        if (input.underIds.length === 0) return { kind: 'empty-group' }
        if (input.underIds.length > MAX_UNDER_IDS)
            return { kind: 'group-too-large', count: input.underIds.length }
    }

    const filter: NonNullable<ServicesListQuery['filter']> = {}
    const q = input.q.trim()
    if (q !== '') filter.name = { operator: 'ilike', value: `%${q}%` }
    // A kind the contract does not accept is not sent: the server would reject the whole page.
    const kind = FILTERABLE_KINDS.find((value) => value === input.kind)
    if (kind !== undefined) filter.type = { operator: 'eq', value: kind }
    if (input.status !== 'all')
        filter.isActive = { operator: 'eq', value: input.status === 'active' }
    if (input.underIds !== null)
        filter.id = { operator: 'in', value: [...input.underIds] }

    const sort = input.sort
    const sortableId =
        sort !== null && isServerSortColumn(sort.id) ? sort.id : null
    const query: ServicesListQuery = {
        limit: input.limit,
        offset: input.offset,
        sortBy:
            sortableId === null ? SERVER_SORT.name : SERVER_SORT[sortableId],
        sortDirection: sortableId === null ? 'asc' : (sort?.direction ?? 'asc'),
        ...(Object.keys(filter).length === 0 ? {} : { filter }),
    }
    return { kind: 'query', query }
}

// ── bulk ─────────────────────────────────────────────────────────────────────

export type BulkAction = 'pause' | 'resume' | 'redeploy'

/** The environment fields bulk redeploy chooses between (a subset of the environment row). */
export interface RedeployEnvironment {
    id: string
    name: string
    kind: string
    active: boolean
}

/**
 * The environment a bulk redeploy sends one service to: its production environment when that is
 * active, else its first active stable environment, else its first active environment. Null means
 * the service has nowhere to go; the caller names that service in the failure instead of guessing.
 */
export function resolveRedeployEnvironment(
    environments: readonly RedeployEnvironment[]
): RedeployEnvironment | null {
    const active = environments.filter((environment) => environment.active)
    return (
        active.find(
            (environment) =>
                environment.name.trim().toLowerCase() === 'production'
        ) ??
        active.find((environment) => environment.kind === 'stable') ??
        active[0] ??
        null
    )
}

/**
 * Which of the selected entries an action applies to: pause the active ones, resume the paused
 * ones, redeploy the active ones that are not already rolling out. The rest are returned as
 * `skipped` so the confirm dialog can say how many it leaves alone. The archived flag of the
 * project behind a service is not in the list row, so it cannot skip a service here.
 */
export function bulkTargets(
    action: BulkAction,
    selected: readonly ServiceEntry[]
): { targets: ServiceEntry[]; skipped: ServiceEntry[] } {
    const applies = (entry: ServiceEntry): boolean => {
        if (entry.state === 'draft') return false
        switch (action) {
            case 'pause':
                return entry.active
            case 'resume':
                return !entry.active
            case 'redeploy':
                return entry.active && !isInFlight(entry.latestRelease?.status)
        }
    }
    const targets: ServiceEntry[] = []
    const skipped: ServiceEntry[] = []
    for (const entry of selected)
        (applies(entry) ? targets : skipped).push(entry)
    return { targets, skipped }
}

// ── saved views ──────────────────────────────────────────────────────────────

export interface SavedView {
    name: string
    q: string
    project: string
    kind: string
    status: StatusFilter
    group: boolean
    sort: ServiceSort | null
}

function isStatus(value: unknown): value is StatusFilter {
    return (
        typeof value === 'string' &&
        (STATUS_FILTERS as readonly string[]).includes(value)
    )
}

/** Parse what localStorage holds; anything malformed is dropped rather than thrown. */
export function parseSavedViews(raw: string | null): SavedView[] {
    if (raw === null) return []
    let data: unknown
    try {
        data = JSON.parse(raw)
    } catch {
        return []
    }
    if (!Array.isArray(data)) return []
    const out: SavedView[] = []
    for (const item of data as unknown[]) {
        if (typeof item !== 'object' || item === null) continue
        const v = item as Record<string, unknown>
        if (typeof v.name !== 'string' || v.name.trim() === '') continue
        const sort = v.sort as Record<string, unknown> | null | undefined
        out.push({
            name: v.name.trim(),
            q: typeof v.q === 'string' ? v.q : '',
            project: typeof v.project === 'string' ? v.project : '',
            kind: typeof v.kind === 'string' ? v.kind : '',
            status: isStatus(v.status) ? v.status : 'all',
            group: v.group === true,
            sort: normalizeSort(
                sort &&
                    typeof sort.id === 'string' &&
                    (sort.direction === 'asc' || sort.direction === 'desc')
                    ? { id: sort.id, direction: sort.direction }
                    : null
            ),
        })
    }
    return out
}

/** Add a view, replacing one with the same name (case-insensitive). */
export function upsertView(
    views: readonly SavedView[],
    view: SavedView
): SavedView[] {
    const name = view.name.trim()
    const rest = views.filter(
        (entry) => entry.name.toLowerCase() !== name.toLowerCase()
    )
    return [...rest, { ...view, name }]
}
