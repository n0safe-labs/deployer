/**
 * The deployments ledger's one URL ⇄ contract mapping, plus the sentence and
 * the empty state it renders.
 *
 * The URL is the only filter store (`wave-3/REWORK.md` §2.2, `wave-4/AUDIT.md`
 * §4.2): `q`, `status`, `env`, `project`, `service`, `node`, `sort`, `page`.
 * Nothing here reads a component or localStorage, so the server loader and the
 * client hook can share one derivation and one query key.
 */
import { z } from 'zod'

import type {
    Deployment,
    DeploymentEnvironment,
    DeploymentStatus,
} from '@deployer/contracts-entities'

import { formatNumber } from '@/lib/format/number'
import { listQuerySchema, parseSort } from '@/lib/query/grammar'
import { defineViews } from '@/lib/query/view-registry'

/**
 * The ledger's saved views (`wave-4/22 §3.4`). A slug is a named filter map,
 * never a page, and every reader resolves the same params against the same
 * schema — nothing is replayed from localStorage (AUDIT F1/F2).
 *
 * `failed-7d` and `mine` are absent on purpose: the list contract declares
 * `from`/`to` and the deployment row carries `triggeredBy`, but
 * `deployment.repository.ts` applies neither, so a chip labelled "7 days" or
 * "mine" would show every failed run / everyone's runs. Report, don't fake.
 */
export const DEPLOYMENT_VIEWS = defineViews(
    [
        { slug: 'prod', label: 'Production', params: { env: 'production' } },
        { slug: 'failed', label: 'Failed runs', params: { status: 'failed' } },
    ],
    ['prod']
)

/** Rows per request. The contract's ceiling is 100; one page is what a table shows. */
export const DEPLOYMENT_PAGE_SIZE = 20

/** The statuses the URL accepts, pinned to the contract enum. */
export const STATUS_FILTERS = [
    '',
    'pending',
    'queued',
    'building',
    'deploying',
    'success',
    'failed',
    'cancelled',
] as const satisfies readonly (DeploymentStatus | '')[]

/** `Deployment.environment` is the four-name enum, so the facet is exact. */
export const ENV_FILTERS = [
    '',
    'production',
    'staging',
    'preview',
    'development',
] as const satisfies readonly (DeploymentEnvironment | '')[]

/**
 * `sort` in the one grammar. Only the fields `withSorting` accepts can be
 * sorted: a head that sorted by service name would sort the *page*, not the
 * ledger, and claim the second was the first.
 */
export const SORT_FILTERS = [
    '',
    'createdAt',
    'createdAt.desc',
    'status',
    'status.desc',
] as const

export type LedgerSortKey = 'createdAt' | 'status'

/** The API's own default: newest first. */
export const LEDGER_SORT_DEFAULT = 'createdAt.desc'

/** The URL is the store: every facet below is read from it and written back. */
export const ledgerQuerySchema = listQuerySchema.extend({
    status: z.enum(STATUS_FILTERS).default(''),
    env: z.enum(ENV_FILTERS).default(''),
    sort: z.enum(SORT_FILTERS).default(''),
})

/**
 * The route boundary's schema: the ledger plus the two deprecated aliases the
 * service-creation flow still emits. `environment` is ignored by the ledger and
 * `deploymentId` by this route; they stay declared so those links type-check.
 * No filter control writes either, so they are deliberately absent from
 * `ledgerQuerySchema`.
 */
export const ledgerRouteSearchSchema = ledgerQuerySchema.extend({
    environment: z.string().optional(),
    deploymentId: z.string().optional(),
})

/**
 * `?sort=` → the pair the contract takes. An unknown key falls back to the
 * default instead of sending a field the server would reject.
 */
export function ledgerSort(sort: string): {
    key: LedgerSortKey
    dir: 'asc' | 'desc'
} {
    const parsed = parseSort(sort)
    const key: LedgerSortKey =
        parsed?.key === 'status' ? 'status' : 'createdAt'
    return { key, dir: parsed?.direction ?? 'desc' }
}

export interface LedgerQueryState {
    q: string
    /** Narrowed at the URL, so the filter value is the contract enum. */
    status: DeploymentStatus | ''
    env: DeploymentEnvironment | ''
    project: string
    service: string
    node: string
    sort: string
    page: number
}

/**
 * URL state → one list read. Every facet the contract supports is sent to the
 * server, so the table never filters a window in the browser.
 */
export function ledgerListInput(state: LedgerQueryState) {
    const order = ledgerSort(state.sort)
    const text = state.q.trim()
    const filter = {
        ...(state.project === ''
            ? {}
            : {
                  projectId: {
                      operator: 'eq' as const,
                      value: state.project,
                  },
              }),
        ...(state.service === ''
            ? {}
            : {
                  serviceId: {
                      operator: 'eq' as const,
                      value: state.service,
                  },
              }),
        ...(state.status === ''
            ? {}
            : {
                  status: { operator: 'eq' as const, value: state.status },
              }),
        ...(state.env === ''
            ? {}
            : {
                  environment: {
                      operator: 'eq' as const,
                      value: state.env,
                  },
              }),
        ...(state.node === ''
            ? {}
            : { nodeId: { operator: 'eq' as const, value: state.node } }),
    }
    return {
        query: {
            limit: DEPLOYMENT_PAGE_SIZE,
            offset: (Math.max(1, state.page) - 1) * DEPLOYMENT_PAGE_SIZE,
            sortBy: order.key,
            sortDirection: order.dir,
            ...(text === '' ? {} : { q: text }),
            ...(Object.keys(filter).length === 0 ? {} : { filter }),
        },
    }
}

/** `3 runs · 1 failed` — never a bare `3` with the unit left to the reader. */
export function plural(count: number, one: string, many: string): string {
    return `${formatNumber(count)} ${count === 1 ? one : many}`
}

/**
 * The ledger's caption. Every number states what it counts: `total` is the
 * server's `meta.total` (the whole match), the outcome counts are this page's
 * rows, and `shown` says how many of the match the page holds. A cancelled run
 * is counted, so the parts can never add up to less than `shown`.
 */
export function ledgerCaption(input: {
    total: number
    rows: readonly Pick<Deployment, 'status'>[]
}): string {
    const loaded = input.rows.length
    const count = (status: DeploymentStatus) =>
        input.rows.filter((row) => row.status === status).length
    const failed = count('failed')
    const cancelled = count('cancelled')
    const live =
        count('pending') +
        count('queued') +
        count('building') +
        count('deploying')
    const total = Math.max(input.total, loaded)
    const parts = [
        `${plural(total, 'run', 'runs')} match this view`,
        `${formatNumber(loaded)} shown`,
    ]
    if (failed > 0) parts.push(`${formatNumber(failed)} failed`)
    if (cancelled > 0) parts.push(`${formatNumber(cancelled)} cancelled`)
    if (live > 0) parts.push(`${formatNumber(live)} in progress`)
    return parts.join(' · ')
}

export interface LedgerEmpty {
    title: string
    reason: string
    action: { label: string; href?: string }
    /** The node clause is cleared in place, not navigated away from. */
    clearsNode?: boolean
}

/**
 * The three zero-row cases, in order of specificity: a node scope hides every
 * run on purpose, a mesh with no service has never deployed anything, and a
 * mesh with services simply has no run in this scope yet. The filtered case is
 * the table shell's, and wins over all three.
 */
export function ledgerEmpty(input: {
    node: string
    services: number
    projectsHref: string
    servicesHref: string
}): LedgerEmpty {
    if (input.node !== '') {
        return {
            title: 'No runs on this node',
            reason: `Nothing has been deployed to node ${input.node.slice(0, 8)}.`,
            action: { label: 'Show all nodes' },
            clearsNode: true,
        }
    }
    if (input.services === 0) {
        return {
            title: 'No deployments yet',
            reason: 'A run appears here when a service is deployed, and no service exists yet.',
            action: { label: 'Go to projects', href: input.projectsHref },
        }
    }
    return {
        title: 'No runs in this view',
        reason: `${plural(input.services, 'service exists', 'services exist')}, but none has been deployed here.`,
        action: { label: 'Open services', href: input.servicesHref },
    }
}
