import z from 'zod/v4'

/** The pagination metadata every screen list returns, so paging is uniform. */
export const screenListMetaSchema = z.object({
    total: z.number().int(),
    limit: z.number().int(),
    offset: z.number().int(),
    hasMore: z.boolean(),
    /**
     * Present when the identity list it forwards from declares them (the users
     * directory does); the page pair is what its table chrome prints.
     */
    page: z.number().int().min(1).optional(),
    pageSize: z.number().int().min(1).optional(),
})
