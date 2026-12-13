import type {
    BffActivityEvent,
    BffWatchSubscription,
} from '@deployer/bff-contracts/modules/activity'

export type {
    BffActivityEvent,
    BffWatchList,
    BffWatchSubscription,
} from '@deployer/bff-contracts/modules/activity'

/** What can be watched (the contract's closed vocabulary). */
export type WatchResourceKind = 'project' | 'service'

/**
 * The documented feed-kind vocabulary (the project contract's
 * `projectActivityKinds`), with the operator's word for each. The stored
 * `kind` column is open text, so a kind outside this list still renders —
 * `activityKindLabel` humanises it instead of dropping the row.
 */
export const ACTIVITY_KIND_OPTIONS = [
    { value: 'all', label: 'Any kind' },
    { value: 'deployment_started', label: 'Deployment started' },
    { value: 'deployment_finished', label: 'Deployment finished' },
    { value: 'service_created', label: 'Service created' },
    { value: 'service_deleted', label: 'Service deleted' },
    { value: 'config_applied', label: 'Config applied' },
    { value: 'member_added', label: 'Member added' },
    { value: 'comment_posted', label: 'Comment posted' },
    { value: 'release_created', label: 'Release created' },
] as const

/** Every filter value the kind picker offers, for the URL schema's `oneOf`. */
export const ACTIVITY_KIND_VALUES = ACTIVITY_KIND_OPTIONS.map(
    (option) => option.value
)

/** The feed page size the project surface reads (the contract's default). */
export const ACTIVITY_PAGE_SIZE = 20

const ACTIVITY_KIND_LABELS: Record<string, string> = Object.fromEntries(
    ACTIVITY_KIND_OPTIONS.filter((option) => option.value !== 'all').map(
        (option) => [option.value, option.label]
    )
)

/**
 * How a feed kind reads to an operator. A documented kind uses its word;
 * any other stored kind (the column is open text) is humanised from its
 * snake_case spelling, never hidden and never invented as a known event.
 */
export function activityKindLabel(kind: string): string {
    const known = ACTIVITY_KIND_LABELS[kind]
    if (known !== undefined) return known
    const words = kind.replace(/_/g, ' ').trim()
    if (words === '') return 'Activity'
    return words.charAt(0).toUpperCase() + words.slice(1)
}

/**
 * Who acted, in one name. A `system` row is the platform ("System"); the
 * caller's own row is "You"; a resolved person is their display name; an
 * unresolved or deleted actor (`actorName` null) is "Someone" — the honest
 * label the approvals panel uses — never an invented name.
 */
export function activityActorLabel(
    event: Pick<BffActivityEvent, 'actorKind' | 'actorName' | 'isOwn'>
): string {
    if (event.actorKind === 'system') return 'System'
    if (event.isOwn) return 'You'
    return event.actorName ?? 'Someone'
}

/**
 * The target's display name when the writer stored one, else null. The
 * resource id stays available to the row as machine text; a missing label
 * is never filled with a guessed name.
 */
export function activityTargetLabel(
    event: Pick<BffActivityEvent, 'resourceLabel'>
): string | null {
    return event.resourceLabel
}

/**
 * A feed row's stored link, only when it is an internal dashboard path.
 * The href is writer-stored; an absolute or protocol-relative value renders
 * as plain text instead of sending the reader off-site from a feed row.
 */
export function safeActivityHref(href: string): string | null {
    if (!href.startsWith('/')) return null
    if (href.startsWith('//')) return null
    return href
}

// ── Filters: URL state → the list procedure's input ─────────────────────────

export interface ActivityFilterState {
    /** One kind value from `ACTIVITY_KIND_VALUES`, or `all`. */
    kind: string
    /** A user id to narrow to; empty means anyone. */
    actor: string
    /** Window start as typed in the URL (date or datetime); empty is open. */
    from: string
    /** Window end as typed in the URL (date or datetime); empty is open. */
    to: string
    /** 1-based page. */
    page: number
}

/** The unfiltered state: no kind, anyone, open window, first page. */
export const EMPTY_ACTIVITY_FILTERS: ActivityFilterState = {
    kind: 'all',
    actor: '',
    from: '',
    to: '',
    page: 1,
}

/** Whether any narrowing filter is set (the page itself is not a filter). */
export function hasActiveActivityFilters(state: ActivityFilterState): boolean {
    return (
        (state.kind !== 'all' && state.kind !== '') ||
        state.actor.trim() !== '' ||
        state.from.trim() !== '' ||
        state.to.trim() !== ''
    )
}

/**
 * One URL window value as the contract's ISO datetime input. A bare date is
 * the whole day at its edge (`from` the first instant, `to` the last); a
 * parseable datetime normalises to canonical ISO; anything else passes
 * through verbatim so the server's typed refusal, not a silent rewrite,
 * answers the bad value.
 */
export function normalizeActivityWindowValue(
    value: string,
    edge: 'from' | 'to'
): string | null {
    const trimmed = value.trim()
    if (trimmed === '') return null
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
        return edge === 'from'
            ? `${trimmed}T00:00:00.000Z`
            : `${trimmed}T23:59:59.999Z`
    }
    const parsed = Date.parse(trimmed)
    if (!Number.isNaN(parsed)) return new Date(parsed).toISOString()
    return trimmed
}

export interface ActivityListQuery {
    projectId: string
    kinds?: string[]
    actorId?: string
    from?: string
    to?: string
    page: number
    pageSize: number
}

/**
 * The feed's URL state to the procedure's query: defaults and "all" are
 * left out, the window edges normalise, and the page comes from the URL
 * grammar (`page` is 1-based there and here).
 */
export function activityListInput(
    projectId: string,
    state: ActivityFilterState
): ActivityListQuery {
    const actor = state.actor.trim()
    const from = normalizeActivityWindowValue(state.from, 'from')
    const to = normalizeActivityWindowValue(state.to, 'to')
    return {
        projectId,
        ...(state.kind === 'all' || state.kind === ''
            ? {}
            : { kinds: [state.kind] }),
        ...(actor === '' ? {} : { actorId: actor }),
        ...(from === null ? {} : { from }),
        ...(to === null ? {} : { to }),
        page: Math.max(1, Math.floor(state.page) || 1),
        pageSize: ACTIVITY_PAGE_SIZE,
    }
}

// ── Watches ─────────────────────────────────────────────────────────────────

/** One subscription as the derivation needs it (a BFF watch row qualifies). */
export type WatchLike = Pick<
    BffWatchSubscription,
    'resourceKind' | 'resourceId'
>

/** The caller's subscription for one triple, when it exists. */
export function watchFor<T extends WatchLike>(
    watches: readonly T[],
    resourceKind: WatchResourceKind,
    resourceId: string
): T | undefined {
    return watches.find(
        (watch) =>
            watch.resourceKind === resourceKind &&
            watch.resourceId === resourceId
    )
}

/** Whether the caller already watches this project/service triple. */
export function isWatched(
    watches: readonly WatchLike[],
    resourceKind: WatchResourceKind,
    resourceId: string
): boolean {
    return watchFor(watches, resourceKind, resourceId) !== undefined
}

/**
 * How a watch renders in a list: the BFF-enriched label when the resource
 * could be named, else its id. A null label means the resource is gone or
 * not visible to the caller — the subscription itself still lists.
 */
export function watchLabel(watch: BffWatchSubscription): string {
    return watch.resourceLabel ?? watch.resourceId
}

/** The kind word for a watch row: "Project" or "Service". */
export function watchKindWord(resourceKind: WatchResourceKind): string {
    return resourceKind === 'project' ? 'Project' : 'Service'
}

function recordOf(value: unknown): Record<string, unknown> | null {
    return typeof value === 'object' && value !== null
        ? (value as Record<string, unknown>)
        : null
}

export interface WatchNotVisibleRefusal {
    projectId: string
    resourceKind: WatchResourceKind
    resourceId: string
}

/**
 * The refused triple of a `watch_not_visible` refusal, read from the typed
 * payload, or null for any other failure. Both wire shapes are honoured:
 * the oRPC error's own `code` (`WATCH_NOT_VISIBLE`) and the payload's
 * literal code (`watch_not_visible`) under `data`.
 */
export function watchNotVisibleRefusal(
    error: unknown
): WatchNotVisibleRefusal | null {
    const record = recordOf(error)
    if (record === null) return null
    const data = recordOf(record['data'])
    const code = record['code']
    const dataCode = data?.['code']
    const isRefusal =
        code === 'WATCH_NOT_VISIBLE' ||
        dataCode === 'watch_not_visible' ||
        dataCode === 'WATCH_NOT_VISIBLE'
    if (!isRefusal || data === null) return null
    const projectId = data['projectId']
    const resourceKind = data['resourceKind']
    const resourceId = data['resourceId']
    if (typeof projectId !== 'string') return null
    if (resourceKind !== 'project' && resourceKind !== 'service') return null
    if (typeof resourceId !== 'string') return null
    return { projectId, resourceKind, resourceId }
}

/**
 * The sentence a refused watch shows, naming the object: the caller learns
 * only that THIS watch cannot be created (existence is not leaked).
 */
export function watchNotVisibleSentence(displayName: string): string {
    return `${displayName} is not visible to you, so it cannot be watched. It may have been deleted, or you may not have access to its project.`
}
