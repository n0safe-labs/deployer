import { z } from 'zod'

// Auto-generated flags — DO NOT EDIT
export const page = true;
export const layout = false;

export const Route = {
    name: 'Metrics',
    params: z.object({}),
    // Search scaffolded from lib/url-state schemas — hand-maintain here.
    search: z.looseObject({
        metric: z.string().optional(),
        service: z.string().optional(),
        range: z.enum(['1h', '6h', '24h', '7d']).optional(),
    }),
}
