import { z } from 'zod'

import { auditEndpoints } from '@/domains/audit/endpoints'
import { listQuerySchema } from '@/lib/query'
import { defineViews } from '@/lib/query/view-registry'

import { auditFilters, type AuditFilterInput } from './audit-filter'

/** The API's ceiling for one list page; the table never asks for another size. */
export const AUDIT_PAGE_SIZE = 100

/** The 5000-row export cap, printed before the download so the limit travels with the file. */
export const AUDIT_EXPORT_CAP = 5000

/** The one sentence the loader's fallback and the view both paint, so the header never shifts. */
export const AUDIT_FRAME_DESCRIPTION =
    'Every authentication and platform action the platform recorded: who did it, to what, from where. Newest first, UTC.'

/**
 * The audit URL. It extends the shared filter grammar (`q`, `from`, `to`) with
 * the three audit facets and the open History target, so Back and a shared link
 * restore the same ledger (AUDIT F2 / wave-4 03 D1).
 *
 * `history` is a view, not a filter: it is absent from `LIST_FILTER_KEYS`, so
 * "Clear filters" never closes a row's history.
 */
export const auditListQuerySchema = listQuerySchema.extend({
    action: z.string().default(''),
    actorId: z.string().default(''),
    targetId: z.string().default(''),
    history: z.string().default(''),
})

/**
 * The audit ledger's saved views (`wave-4/22 §3.4`), resolved against
 * `auditListQuerySchema`. `role-changes` is `q=role-` because the contract's
 * `action` is exact-match while `q` is an ILIKE over action, actor and target —
 * the only way to express the four `role-*` events as one view. `last-24h` pins
 * a relative window, materialised by the page so the URL stays a slug (F2).
 */
export const AUDIT_VIEWS = defineViews(
    [
        { slug: 'role-changes', label: 'Role changes', params: { q: 'role-' } },
        { slug: 'last-24h', label: 'Last 24 hours', params: { from: '-24h' } },
    ],
    ['role-changes', 'last-24h']
)

/** One page request: the shared filter payload plus the offset pager. */
export function auditQueryInput(input: AuditFilterInput, offset = 0) {
    return {
        query: {
            ...auditFilters(input),
            limit: AUDIT_PAGE_SIZE,
            offset,
        },
    }
}

/**
 * The infinite options the loader prefetches and the view reads. One owner for
 * the key, so a bookmarked filter hydrates instead of painting a skeleton over
 * data the server already had.
 */
export function auditInfiniteOptions(input: AuditFilterInput) {
    return auditEndpoints.list.infiniteOptions({
        input: (offset: number) => auditQueryInput(input, offset),
        initialPageParam: 0,
        getNextPageParam: (last, _pages, lastOffset) =>
            last.meta.hasMore ? lastOffset + AUDIT_PAGE_SIZE : undefined,
    })
}

/** The loader's validated search params → the toolbar's raw fields. */
export function auditFilterInputFrom(search: {
    readonly q?: string
    readonly action?: string
    readonly actorId?: string
    readonly targetId?: string
    readonly from?: string
    readonly to?: string
}): AuditFilterInput {
    return {
        q: search.q ?? '',
        action: search.action ?? '',
        actorId: search.actorId ?? '',
        targetId: search.targetId ?? '',
        from: search.from ?? '',
        to: search.to ?? '',
    }
}
