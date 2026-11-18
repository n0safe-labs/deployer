import { z } from 'zod'

/**
 * The inbox's URL state (46:94, 32:87): the URL is the store, so a filtered
 * queue survives reload and Back.
 *
 * `type` keeps the value the deleted settings route redirects to
 * (`?type=approval`), and doubles as the kind filter on the same list.
 */
export const INBOX_STATES = ['open', 'snoozed', 'dismissed'] as const
export const INBOX_FILTER_KINDS = [
    'approval',
    'admission',
    'deployment',
    'node',
    'edge',
    'mesh',
] as const
export const INBOX_KINDS = ['all', ...INBOX_FILTER_KINDS] as const

export const INBOX_QUERY_SCHEMA = z.object({
    state: z.enum(INBOX_STATES).default('open'),
    type: z.enum(INBOX_KINDS).default('all'),
})

export type InboxState = (typeof INBOX_STATES)[number]
export type InboxFilterKind = (typeof INBOX_FILTER_KINDS)[number]
export type InboxKind = (typeof INBOX_KINDS)[number]
export type InboxQuery = z.infer<typeof INBOX_QUERY_SCHEMA>

export const INBOX_STATE_LABELS: Record<InboxState, string> = {
    open: 'Inbox',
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
