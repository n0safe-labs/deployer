import { z } from 'zod'

// Auto-generated flags — DO NOT EDIT
export const page = true
export const layout = false

export const Route = {
    name: 'FleetTasks',
    params: z.object({}),
    // Search scaffolded from lib/url-state schemas — hand-maintain here.
    search: z.looseObject({
        q: z.string().optional(),
        nodeId: z.string().optional(),
        serviceId: z.string().optional(),
        state: z.string().optional(),
        eventKind: z.enum(['all', 'observed', 'state-change']).optional(),
        action: z.string().optional(),
        offset: z.number().int().optional(),
        limit: z.number().int().optional(),
        opOffset: z.number().int().optional(),
        opLimit: z.number().int().optional(),
    }),
}
