import { z } from 'zod'

// Auto-generated flags — DO NOT EDIT
export const page = true
export const layout = false

export const Route = {
    name: 'Search',
    params: z.object({}),
    // Search scaffolded from lib/url-state schemas — hand-maintain here.
    search: z.looseObject({
        q: z.string().optional(),
        kind: z
            .enum([
                'all',
                'project',
                'service',
                'release',
                'database',
                'domain',
                'incident',
                'schedule',
                'preview',
                'runbook',
                'template',
            ])
            .optional(),
        project: z.string().optional(),
        offset: z.number().int().optional(),
        limit: z.number().int().optional(),
    }),
}
