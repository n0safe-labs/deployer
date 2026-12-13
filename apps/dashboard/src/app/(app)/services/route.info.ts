import { z } from 'zod'

// Auto-generated flags — DO NOT EDIT
export const page = true;
export const layout = false;

export const Route = {
    name: 'Services',
    params: z.object({}),
    // Search scaffolded from lib/url-state schemas — hand-maintain here.
    search: z.looseObject({
        q: z.string().optional(),
        under: z.string().optional(),
        kind: z.string().optional(),
        status: z.enum(['all', 'active', 'paused', 'failed']).optional(),
        group: z.boolean().optional(),
        sort: z.string().optional(),
        offset: z.number().int().optional(),
        limit: z.number().int().optional(),
        new: z.string().optional(),
        image: z.string().optional(),
    }),
}
