import { z } from 'zod'

import { listQuerySchema } from '@/lib/query/grammar'

/**
 * The nodes URL: the tab plus each tab's own facets. One schema for the route
 * boundary and the client hook, so a facet the view writes cannot be stripped
 * on the way in.
 *
 * `tab` is a navigation and `presence`/`plane`/`join` are the tabs' filters;
 * every one survives reload and Back (wave-4 04 §3, wave-3 37 §2).
 */
export const nodesQuerySchema = listQuerySchema.extend({
    tab: z.enum(['fleet', 'membership', 'capacity']).default('fleet'),
    presence: z.enum(['', 'live', 'stale', 'down', 'drained']).default(''),
    plane: z.enum(['', 'mismatch']).default(''),
    join: z.enum(['', '1']).default(''),
})
