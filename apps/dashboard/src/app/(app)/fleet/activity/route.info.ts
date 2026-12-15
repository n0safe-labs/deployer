import { z } from 'zod'

// Auto-generated flags — DO NOT EDIT
export const page = true
export const layout = false

export const Route = {
    name: 'FleetActivity',
    params: z.object({}),
    // Search scaffolded from lib/url-state schemas — hand-maintain here.
    search: z.looseObject({
        status: z
            .enum(['all', 'error', 'running', 'completed', 'queued', 'info'])
            .optional(),
        source: z
            .enum(['all', 'container', 'image', 'volume', 'network'])
            .optional(),
        offset: z.number().int().optional(),
        limit: z.number().int().optional(),
    }),
}
