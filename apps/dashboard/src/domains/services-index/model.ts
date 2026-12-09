/**
 * The cross-project services list, as pure functions: flatten every project's services into one
 * list, filter, sort and group it. The screen fans out the real project reads and hands the
 * results here, so everything below is testable without a network.
 */

export interface ProjectRef {
    id: string
    name: string
    archived: boolean
}

export interface ServiceReleaseRef {
    id: string
    status: string
    createdAt: string
}

/** The fields of a project service row this list needs (a subset of `ProjectServiceRow`). */
export interface ServiceSource {
    id: string
    name: string
    description: string | null
    type: string
    providerId: string
    active: boolean
    port: number | null
    updatedAt: string
    latestRelease: ServiceReleaseRef | null
    /** The nearest `ownership.owner` on its group chain, when the catalog read it. */
    owner?: string | null
    /** The newest stored probe, when the catalog read it. Null = never probed. */
    health?: ServiceHealthRef | null
    /** Declared `service_dependencies` edges, when the catalog read them. */
    dependencies?: ServiceDependencyCount | null
}

export interface ServiceHealthRef {
    status: 'healthy' | 'unhealthy' | 'unknown' | 'starting'
    checkedAt: string
}

export interface ServiceDependencyCount {
    declared: number
    required: number
}

export interface ServiceEntry {
    /** `projectId/serviceId`: unique across projects, used as the table row id. */
    key: string
    id: string
    name: string
    description: string | null
    projectId: string
    projectName: string
    projectArchived: boolean
    type: string
    providerId: string
    active: boolean
    port: number | null
    updatedAt: string
    latestRelease: ServiceReleaseRef | null
    owner: string | null
    health: ServiceHealthRef | null
    dependencies: ServiceDependencyCount | null
}

export function serviceKey(projectId: string, serviceId: string): string {
    return `${projectId}/${serviceId}`
}

/** Split a row key back into its ids; `null` for anything that is not a key. */
export function parseServiceKey(
    key: string
): { projectId: string; serviceId: string } | null {
    const at = key.indexOf('/')
    if (at <= 0 || at === key.length - 1) return null
    return { projectId: key.slice(0, at), serviceId: key.slice(at + 1) }
}

export interface ProjectServices {
    project: ProjectRef
    services: readonly ServiceSource[]
}

/** One entry per service of every project, in project then service order of the input. */
export function flattenServices(
    projects: readonly ProjectServices[]
): ServiceEntry[] {
    const out: ServiceEntry[] = []
    for (const { project, services } of projects) {
        for (const service of services) {
            out.push({
                key: serviceKey(project.id, service.id),
                id: service.id,
                name: service.name,
                description: service.description,
                projectId: project.id,
                projectName: project.name,
                projectArchived: project.archived,
                type: service.type,
                providerId: service.providerId,
                active: service.active,
                port: service.port,
                updatedAt: service.updatedAt,
                latestRelease: service.latestRelease,
                owner: service.owner ?? null,
                health: service.health ?? null,
                dependencies: service.dependencies ?? null,
            })
        }
    }
    return out
}

// ── filter ───────────────────────────────────────────────────────────────────

export const STATUS_FILTERS = ['all', 'active', 'paused', 'failed'] as const
export type StatusFilter = (typeof STATUS_FILTERS)[number]

export interface ServiceFilter {
    q: string
    /** Project id; empty for every project. */
    project: string
    /** Service type as stored; empty for every kind. */
    kind: string
    status: StatusFilter
}

/** The release states that mean "work is in flight". */
const IN_FLIGHT = new Set(['pending', 'queued', 'building', 'deploying'])

export function isInFlight(status: string | undefined): boolean {
    return status !== undefined && IN_FLIGHT.has(status)
}

export function matchesFilter(
    entry: ServiceEntry,
    filter: ServiceFilter
): boolean {
    if (filter.project !== '' && entry.projectId !== filter.project)
        return false
    if (filter.kind !== '' && entry.type !== filter.kind) return false
    switch (filter.status) {
        case 'active':
            if (!entry.active) return false
            break
        case 'paused':
            if (entry.active) return false
            break
        case 'failed':
            if (entry.latestRelease?.status !== 'failed') return false
            break
        case 'all':
            break
    }
    const needle = filter.q.trim().toLowerCase()
    if (needle !== '') {
        const hay =
            `${entry.name} ${entry.projectName} ${entry.type}`.toLowerCase()
        if (!hay.includes(needle)) return false
    }
    return true
}

export function filterServices(
    entries: readonly ServiceEntry[],
    filter: ServiceFilter
): ServiceEntry[] {
    return entries.filter((entry) => matchesFilter(entry, filter))
}

/** The distinct service types present, sorted, for the kind filter. */
export function distinctKinds(entries: readonly ServiceEntry[]): string[] {
    return [...new Set(entries.map((entry) => entry.type))].sort((a, b) =>
        a.localeCompare(b)
    )
}

// ── sort ─────────────────────────────────────────────────────────────────────

/** `project` is the old id of the Where column (it sorted by project name); it is still read, as `where`. */
export const SORT_COLUMNS = [
    'name',
    'where',
    'project',
    'kind',
    'status',
    'release',
    'deployed',
] as const
export type SortColumn = (typeof SORT_COLUMNS)[number]

export interface ServiceSort {
    id: string
    direction: 'asc' | 'desc'
}

function text(a: string, b: string): number {
    return a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true })
}

/** Order in which release states read, most urgent first: moving, then failed, then settled. */
const RELEASE_RANK: Record<string, number> = {
    building: 0,
    deploying: 0,
    queued: 1,
    pending: 1,
    awaiting_approval: 2,
    failed: 3,
    success: 4,
    cancelled: 5,
}

function releaseRank(entry: ServiceEntry): number {
    if (entry.latestRelease === null) return 9
    return RELEASE_RANK[entry.latestRelease.status] ?? 8
}

function deployedAt(entry: ServiceEntry): number {
    if (entry.latestRelease === null) return Number.NEGATIVE_INFINITY
    const time = Date.parse(entry.latestRelease.createdAt)
    return Number.isNaN(time) ? Number.NEGATIVE_INFINITY : time
}

/** Maps the old `project` sort id to `where`, so saved views and links made before keep their order. */
export function normalizeSort(sort: ServiceSort | null): ServiceSort | null {
    return sort !== null && sort.id === 'project'
        ? { ...sort, id: 'where' }
        : sort
}

/** The group path of a service, or '' when it is not known. */
export type WhereOf = (entry: ServiceEntry) => string

function whereKey(entry: ServiceEntry, whereOf: WhereOf | undefined): string {
    const path = whereOf?.(entry) ?? ''
    return path === '' ? entry.projectName : path
}

function compareBy(
    id: string,
    a: ServiceEntry,
    b: ServiceEntry,
    whereOf: WhereOf | undefined
): number {
    switch (id) {
        case 'where':
        case 'project':
            return text(whereKey(a, whereOf), whereKey(b, whereOf))
        case 'kind':
            return text(a.type, b.type)
        case 'status':
            return Number(b.active) - Number(a.active)
        case 'release':
            return releaseRank(a) - releaseRank(b)
        case 'deployed': {
            const left = deployedAt(a)
            const right = deployedAt(b)
            if (left === right) return 0
            return left < right ? -1 : 1
        }
        case 'name':
        default:
            return text(a.name, b.name)
    }
}

/**
 * A sorted copy. Ties fall back to project then service name, so the order is stable and a
 * refetch never shuffles equal rows. A service that never deployed sorts as the oldest.
 * `whereOf` gives the group path for the `where` column; without it, or for a service it does not
 * know (''), the project name stands in.
 */
export function sortServices(
    entries: readonly ServiceEntry[],
    sort: ServiceSort | null,
    whereOf?: WhereOf
): ServiceEntry[] {
    const id = sort?.id ?? 'name'
    const sign = sort?.direction === 'desc' ? -1 : 1
    return [...entries].sort((a, b) => {
        const primary = compareBy(id, a, b, whereOf) * sign
        if (primary !== 0) return primary
        return text(a.projectName, b.projectName) || text(a.name, b.name)
    })
}

// ── group ────────────────────────────────────────────────────────────────────

export interface ServiceGroup {
    projectId: string
    projectName: string
    projectArchived: boolean
    entries: ServiceEntry[]
}

/** Entries grouped by project; groups ordered by project name, entries keep their order. */
export function groupByProject(
    entries: readonly ServiceEntry[]
): ServiceGroup[] {
    const groups = new Map<string, ServiceGroup>()
    for (const entry of entries) {
        const group = groups.get(entry.projectId)
        if (group) group.entries.push(entry)
        else {
            groups.set(entry.projectId, {
                projectId: entry.projectId,
                projectName: entry.projectName,
                projectArchived: entry.projectArchived,
                entries: [entry],
            })
        }
    }
    return [...groups.values()].sort((a, b) =>
        text(a.projectName, b.projectName)
    )
}

// ── pages ────────────────────────────────────────────────────────────────────

export function pageOf<T>(
    items: readonly T[],
    offset: number,
    limit: number
): T[] {
    return items.slice(
        Math.max(0, offset),
        Math.max(0, offset) + Math.max(0, limit)
    )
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
 * ones, redeploy the active ones that are not archived and not already rolling out. The rest are
 * returned as `skipped` so the confirm dialog can say how many it leaves alone.
 */
export function bulkTargets(
    action: BulkAction,
    selected: readonly ServiceEntry[]
): { targets: ServiceEntry[]; skipped: ServiceEntry[] } {
    const applies = (entry: ServiceEntry): boolean => {
        switch (action) {
            case 'pause':
                return entry.active
            case 'resume':
                return !entry.active && !entry.projectArchived
            case 'redeploy':
                return (
                    entry.active &&
                    !entry.projectArchived &&
                    !isInFlight(entry.latestRelease?.status)
                )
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
