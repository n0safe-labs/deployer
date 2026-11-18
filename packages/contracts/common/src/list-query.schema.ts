import z from 'zod'

/**
 * The list grammar every list contract shares (22 §3.1, 40 §1).
 *
 * `q` is the only free text; `limit` is capped so no surface can ask for the
 * whole table; `meta` names the page back so a table prints `1–20 of 1 284`
 * from `total` and never from `rows.length`.
 */
export const listQueryTextSchema = z.string().trim().max(120).optional()
export type ListQueryText = z.infer<typeof listQueryTextSchema>

/** Ledger window, inclusive. Absent means "unfiltered", never "today". */
export const listDateRangeSchema = z.object({
    from: z.coerce.date().optional(),
    to: z.coerce.date().optional(),
})
export type ListDateRange = z.infer<typeof listDateRangeSchema>

export const listLimitSchema = z.coerce
    .number()
    .int()
    .min(1)
    .max(100)
    .default(20)
export const listOffsetSchema = z.coerce.number().int().min(0).default(0)
export const listSortDirectionSchema = z.enum(['asc', 'desc'])

/**
 * The page the table renders.
 *
 * `page`/`pageSize` are the canonical pair (22 §3.1). `limit`/`offset` remain
 * accepted input because the shared list builder in `@deployer/orpc-utils` still
 * emits them and every repository returns its meta straight through; consumers
 * read `page ?? floor(offset/limit)+1`. ponytail: two shapes, one truth — delete
 * `limit`/`offset` here once the builder emits `page`/`pageSize`.
 */
export const listMetaSchema = z.object({
    total: z.number().int().min(0),
    page: z.number().int().min(1).optional(),
    pageSize: z.number().int().min(1).optional(),
    limit: z.number().int().min(1).optional(),
    offset: z.number().int().min(0).optional(),
    hasMore: z.boolean(),
})
export type ListMeta = z.infer<typeof listMetaSchema>
