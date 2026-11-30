import { z } from 'zod'

import { listQuerySchema } from '@/lib/query/grammar'

/**
 * The audit URL. It extends the shared filter grammar (`q`, `from`, `to`) with
 * the three audit facets and the open History target, so Back and a shared link
 * restore the same ledger (AUDIT F2 / wave-4 03 D1).
 *
 * This module is the schema's only home: `route.info.ts` and the view both read
 * this object, so the route boundary cannot strip a facet the toolbar writes.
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
