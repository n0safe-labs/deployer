import { z } from 'zod'

import { listQuerySchema } from '@/lib/query/grammar'

/**
 * The environments ledger's URL state (`wave-4/22 §3.1`).
 *
 * `env` is the left side of a comparison, `vs` the right one — both are
 * environment ids, so a copied link reproduces the pair. `view=coverage` is the
 * matrix view on the same route (`wave-4/07 §3`).
 */
export const environmentsQuerySchema = listQuerySchema.extend({
    vs: z.string().default(''),
})

export type EnvironmentsQuery = z.infer<typeof environmentsQuerySchema>

/** `view=coverage`: one row per service, one column per environment. */
export const COVERAGE_VIEW = 'coverage'

/** Sentinel for a `Select` whose empty value Radix refuses to render. */
export const NO_COMPARE = 'none'
