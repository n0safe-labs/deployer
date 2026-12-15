import { z } from 'zod'

// Auto-generated flags — DO NOT EDIT
export const page = true
export const layout = false

export const Route = {
    name: 'DatabasesDatabaseId',
    params: z.object({
        databaseId: z.string(),
    }),
    // Search scaffolded from lib/url-state schemas — hand-maintain here.
    search: z.looseObject({
        tab: z
            .enum([
                'overview',
                'lifecycle',
                'connection',
                'backups',
                'branches',
                'pitr',
                'ha',
            ])
            .optional(),
    }),
}
