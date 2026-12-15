import { z } from 'zod'

// Auto-generated flags — DO NOT EDIT
export const page = true
export const layout = false

export const Route = {
    name: 'FleetServicesServiceName',
    params: z.object({
        serviceName: z.string(),
    }),
    // Search scaffolded from lib/url-state schemas — hand-maintain here.
    search: z.looseObject({
        tab: z
            .enum(['tasks', 'configuration', 'data', 'logs', 'history'])
            .optional(),
        past: z.boolean().optional(),
    }),
}
