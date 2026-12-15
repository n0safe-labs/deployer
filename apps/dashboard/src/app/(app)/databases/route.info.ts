import { z } from 'zod'

// Auto-generated flags — DO NOT EDIT
export const page = true
export const layout = false

export const Route = {
    name: 'Databases',
    params: z.object({}),
    // Search scaffolded from lib/url-state schemas — hand-maintain here.
    search: z.looseObject({
        q: z.string().optional(),
        engine: z
            .enum(['all', 'postgres', 'mysql', 'mariadb', 'mongodb', 'redis'])
            .optional(),
        status: z
            .enum([
                'all',
                'provisioning',
                'running',
                'stopped',
                'failed',
                'removing',
            ])
            .optional(),
        project: z.string().optional(),
        sort: z.string().optional(),
        offset: z.number().int().optional(),
        limit: z.number().int().optional(),
        create: z.boolean().optional(),
    }),
}
