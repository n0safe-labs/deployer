import { z } from 'zod'

// Auto-generated flags — DO NOT EDIT
export const page = true;
export const layout = false;

export const Route = {
    name: 'AccessUsers',
    params: z.object({}),
    // Search scaffolded from lib/url-state schemas — hand-maintain here.
    search: z.looseObject({
        q: z.string().optional(),
        role: z.string().optional(),
        status: z.enum(['all', 'suspended']).optional(),
        sort: z.string().optional(),
        offset: z.number().int().optional(),
        limit: z.number().int().optional(),
    }),
}
