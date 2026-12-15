import { z } from 'zod'

// Auto-generated flags — DO NOT EDIT
export const page = true
export const layout = false

export const Route = {
    name: 'Logs',
    params: z.object({}),
    // Search scaffolded from lib/url-state schemas — hand-maintain here.
    search: z.looseObject({
        project: z.string().optional(),
        service: z.string().optional(),
        environment: z.string().optional(),
        deployment: z.string().optional(),
        level: z.enum(['all', 'info', 'warn', 'error']).optional(),
        stream: z.enum(['all', 'stdout', 'stderr']).optional(),
        q: z.string().optional(),
        range: z.enum(['15m', '1h', '6h', '24h', '7d']).optional(),
    }),
}
