import { z } from 'zod'

// Auto-generated flags — DO NOT EDIT
export const page = true
export const layout = false

export const Route = {
    name: 'Previews',
    params: z.object({}),
    // Search scaffolded from lib/url-state schemas — hand-maintain here.
    search: z.looseObject({
        provider: z
            .enum(['all', 'github', 'gitlab', 'bitbucket', 'gitea'])
            .optional(),
        status: z
            .enum([
                'all',
                'queued',
                'provisioning',
                'ready',
                'failed',
                'destroying',
                'destroyed',
                'skipped',
            ])
            .optional(),
        project: z.string().optional(),
        service: z.string().optional(),
        connection: z.string().optional(),
        offset: z.number().int().optional(),
        limit: z.number().int().optional(),
    }),
}
