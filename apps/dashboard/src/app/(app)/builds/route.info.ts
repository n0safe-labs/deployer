import { z } from 'zod'

// Auto-generated flags — DO NOT EDIT
export const page = true
export const layout = false

export const Route = {
    name: 'Builds',
    params: z.object({}),
    // Search scaffolded from lib/url-state schemas — hand-maintain here.
    search: z.looseObject({
        tab: z
            .enum(['attempts', 'artifacts', 'registry', 'capabilities'])
            .optional(),
        project: z.string().optional(),
        state: z
            .enum([
                'all',
                'queued',
                'running',
                'succeeded',
                'failed',
                'cancelled',
                'unavailable',
            ])
            .optional(),
        repository: z.string().optional(),
    }),
}
