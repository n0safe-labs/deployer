import { z } from 'zod'

// Auto-generated flags — DO NOT EDIT
export const page = true
export const layout = false

export const Route = {
    name: 'FleetContainersContainerId',
    params: z.object({
        containerId: z.string(),
    }),
    // Search scaffolded from lib/url-state schemas — hand-maintain here.
    search: z.looseObject({
        tab: z
            .enum(['overview', 'logs', 'processes', 'files', 'terminal'])
            .optional(),
        path: z.string().optional(),
        open: z.string().optional(),
    }),
}
