import { z } from 'zod'

// Auto-generated flags — DO NOT EDIT
export const page = true
export const layout = false

export const Route = {
    name: 'Requests',
    params: z.object({}),
    // Search scaffolded from lib/url-state schemas — hand-maintain here.
    search: z.looseObject({
        range: z.enum(['15m', '1h', '6h', '24h']).optional(),
        host: z.string().optional(),
        path: z.string().optional(),
        method: z
            .enum(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'])
            .optional(),
        status: z.string().optional(),
        statusClass: z.enum(['1xx', '2xx', '3xx', '4xx', '5xx']).optional(),
        service: z.string().optional(),
        router: z.string().optional(),
        request: z.string().optional(),
    }),
}
