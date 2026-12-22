import { z } from 'zod'

// Auto-generated flags — DO NOT EDIT
export const page = true
export const layout = false

export const Route = {
    name: 'MetricsTraces',
    params: z.object({}),
    // Search scaffolded from lib/url-state schemas — hand-maintain here.
    search: z.looseObject({
        service: z.string().optional(),
        operation: z.string().optional(),
        minDurationMs: z.number().int().optional(),
        range: z.enum(['1h', '6h', '24h', '7d']).optional(),
        traceId: z.string().optional(),
        store: z.enum(['tempo', 'persisted_otlp']).optional(),
    }),
}
