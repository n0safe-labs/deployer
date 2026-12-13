import { z } from 'zod'

// Auto-generated flags — DO NOT EDIT
export const page = true;
export const layout = false;

export const Route = {
    name: 'ServicesServiceIdHistory',
    params: z.object({
        serviceId: z.string(),
    }),
    // Search scaffolded from lib/url-state schemas — hand-maintain here.
    search: z.looseObject({
        view: z.enum(['revisions', 'manifest', 'drift']).optional(),
        rev: z.string().optional(),
    }),
}
