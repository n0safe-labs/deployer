import { z } from 'zod'

/**
 * The inbox's URL state (wave-4/03 §2.3, D1/D7): the URL is the store, so a
 * filtered queue survives reload and Back *and* a typed `<Link>` can build it.
 *
 * The values are spelled here and in `../route.info.ts`: that file is rewritten
 * by `dr:build`, which cannot read an imported tuple, so the pair is kept in
 * step by `_utils/__tests__/inbox-route-sync.test.ts` instead of by an import.
 */
export const INBOX_STATES = ['open', 'snoozed', 'dismissed'] as const

/**
 * `incident` is deliberately absent: the row type table gains it only when
 * `attentionKindSchema` does (REWORK §4.1 puts the kind with the incident
 * route). Declaring it here first would render a filter that can never match.
 */
export const INBOX_FILTER_KINDS = [
    'approval',
    'admission',
    'deployment',
    'node',
    'edge',
    'mesh',
] as const

export const INBOX_KINDS = ['all', ...INBOX_FILTER_KINDS] as const

/** `mine` = rows whose closing capability this account holds. */
export const INBOX_OWNER_FILTERS = ['all', 'mine'] as const

/** `severity` = blocking first then oldest; `age` = oldest first, any severity. */
export const INBOX_SORTS = ['severity', 'age'] as const

export const INBOX_QUERY_SCHEMA = z.object({
    state: z.enum(INBOX_STATES).default('open'),
    type: z.enum(INBOX_KINDS).default('all'),
    owner: z.enum(INBOX_OWNER_FILTERS).default('all'),
    sort: z.enum(INBOX_SORTS).default('severity'),
    /** `?approval=<requestId>` — the route-backed decision sheet. */
    approval: z.string().default(''),
    /** `?admission=<requestId>` — the route-backed placement sheet. */
    admission: z.string().default(''),
})

export type InboxState = (typeof INBOX_STATES)[number]
export type InboxFilterKind = (typeof INBOX_FILTER_KINDS)[number]
export type InboxKind = (typeof INBOX_KINDS)[number]
export type InboxOwnerFilter = (typeof INBOX_OWNER_FILTERS)[number]
export type InboxSort = (typeof INBOX_SORTS)[number]
export type InboxQuery = z.infer<typeof INBOX_QUERY_SCHEMA>

export const INBOX_STATE_LABELS: Record<InboxState, string> = {
    open: 'Open',
    snoozed: 'Snoozed',
    dismissed: 'Dismissed',
}

export const INBOX_KIND_LABELS: Record<InboxFilterKind, string> = {
    approval: 'Approval',
    admission: 'Admission',
    deployment: 'Deployment',
    node: 'Node',
    edge: 'Edge',
    mesh: 'Mesh',
}

/**
 * How often the queue re-reads itself.
 *
 * Mirrors `refetchInterval` in `domains/attention/hooks.ts`; the page prints it
 * so a frozen screen is visible. Move this constant into the hook when that
 * file's owner next touches it — two spellings of one interval is one too many.
 */
export const INBOX_REFRESH_MS = 15_000
