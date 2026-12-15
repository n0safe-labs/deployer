import { z } from 'zod'

// Auto-generated flags — DO NOT EDIT
export const page = true
export const layout = false

export const Route = {
    name: 'Releases',
    params: z.object({}),
    // Search scaffolded from lib/url-state schemas — hand-maintain here.
    search: z.looseObject({
        q: z.string().optional(),
        status: z
            .enum([
                'all',
                'awaiting_approval',
                'pending',
                'queued',
                'building',
                'deploying',
                'success',
                'failed',
                'cancelled',
            ])
            .optional(),
        env: z.string().optional(),
        service: z.string().optional(),
        run: z.string().optional(),
        sort: z.string().optional(),
        offset: z.number().int().optional(),
        limit: z.number().int().optional(),
    }),
}
