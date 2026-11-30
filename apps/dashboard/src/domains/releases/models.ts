import type { SortState } from '@deployer/ui/dashboard'
import type { ReleaseListInput } from '@deployer/bff-contracts'

/** Every status the ledger can filter by, with the operator's word for it. */
export const STATUS_OPTIONS = [
    { value: 'all', label: 'Any status' },
    { value: 'awaiting_approval', label: 'Waiting for approval' },
    { value: 'pending', label: 'Pending' },
    { value: 'queued', label: 'Queued' },
    { value: 'building', label: 'Building' },
    { value: 'deploying', label: 'Deploying' },
    { value: 'success', label: 'Live' },
    { value: 'failed', label: 'Failed' },
    { value: 'cancelled', label: 'Cancelled' },
] as const

export type StatusFilter = (typeof STATUS_OPTIONS)[number]['value']

export const STATUS_VALUES = STATUS_OPTIONS.map((option) => option.value)

/** The environment names every project starts with. A custom one still filters, from the URL. */
export const ENVIRONMENT_OPTIONS = [
    { value: 'all', label: 'Any environment' },
    { value: 'production', label: 'Production' },
    { value: 'staging', label: 'Staging' },
    { value: 'preview', label: 'Preview' },
    { value: 'development', label: 'Development' },
] as const

/** The columns the runtime can sort by. Anything else would sort one page and call it the list. */
export const SORTABLE = ['createdAt', 'status'] as const

export type LedgerState = {
    q: string
    status: string
    env: string
    service: string
    sort: SortState | null
    offset: number
    limit: number
}

/** URL state to the procedure's query: defaults and "all" are left out. */
export function ledgerInput(state: LedgerState): ReleaseListInput {
    const sort = state.sort
    const sortBy =
        sort !== null && (SORTABLE as readonly string[]).includes(sort.id)
            ? (sort.id as (typeof SORTABLE)[number])
            : 'createdAt'
    const text = state.q.trim()
    return {
        sortBy,
        sortDirection: sort?.direction ?? 'desc',
        limit: state.limit,
        offset: state.offset,
        ...(text === '' ? {} : { q: text }),
        ...(state.status === 'all'
            ? {}
            : { status: state.status as Exclude<StatusFilter, 'all'> }),
        ...(state.env === 'all' ? {} : { environment: state.env }),
        ...(state.service === '' ? {} : { serviceId: state.service }),
    }
}

/** The first seven characters of a commit, or null when there is none. */
export function shortCommit(commit: string | null): string | null {
    return commit === null || commit === '' ? null : commit.slice(0, 7)
}

/** "main at 3fa2c1d", "main", "3fa2c1d" or null: what a person would say about the source. */
export function sourceLabel(branch: string | null, commit: string | null): string | null {
    const short = shortCommit(commit)
    if (branch !== null && short !== null) return `${branch} at ${short}`
    return branch ?? short
}

/** The label of a release in a sentence: its service when known, else its own name. */
export function releaseTitle(release: {
    serviceName: string | null
    name: string
    environment: string
}): string {
    return `${release.serviceName ?? release.name} in ${release.environment}`
}

export const RANGE_OPTIONS = [
    { value: '1d', label: '24 hours' },
    { value: '7d', label: '7 days' },
    { value: '30d', label: '30 days' },
    { value: '90d', label: '90 days' },
] as const

export const RANGE_VALUES = RANGE_OPTIONS.map((option) => option.value)

/** The window's name in a sentence: "the previous 7 days". */
export function rangeWords(range: string): string {
    return range === '1d'
        ? '24 hours'
        : range === '3d'
          ? '3 days'
          : range === '7d'
            ? '7 days'
            : range === '30d'
              ? '30 days'
              : '90 days'
}

/**
 * How a count moved against the window before it. `null` for the earlier window says "no earlier
 * data", never "up from zero": an unread window is not an empty one.
 */
export function changeSentence(
    current: number,
    previous: number | null,
    range: string
): string {
    if (previous === null) return 'No earlier data to compare with'
    const window = `the previous ${rangeWords(range)}`
    const diff = current - previous
    if (diff === 0) return `Same as ${window}`
    return `${String(Math.abs(diff))} ${diff > 0 ? 'more' : 'fewer'} than ${window}`
}

/** A rate as "93%", or null when nothing backs it. */
export function percentLabel(rate: number | null): string | null {
    return rate === null ? null : `${String(Math.round(rate))}%`
}
