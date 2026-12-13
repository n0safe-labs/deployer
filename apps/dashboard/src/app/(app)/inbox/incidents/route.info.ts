import { z } from 'zod'

// Auto-generated flags — DO NOT EDIT
export const page = true;
export const layout = false;

export const Route = {
    name: 'InboxIncidents',
    params: z.object({}),
    // Search scaffolded from lib/url-state schemas — hand-maintain here.
    search: z.looseObject({
        state: z.enum(['all', 'open', 'resolved']).optional(),
        severity: z.enum(['all', 'blocking', 'action']).optional(),
        service: z.string().optional(),
        window: z.enum(['7d', '30d', '90d', 'all']).optional(),
        offset: z.number().int().optional(),
        limit: z.number().int().optional(),
    }),
}
