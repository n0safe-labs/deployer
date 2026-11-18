import z from 'zod/v4'

/** The pagination metadata every screen list returns, so paging is uniform. */
export const screenListMetaSchema = z.object({
    total: z.number().int(),
    limit: z.number().int(),
    offset: z.number().int(),
    hasMore: z.boolean(),
})
