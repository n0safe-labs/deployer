import { z } from 'zod'

// Auto-generated flags — DO NOT EDIT
export const page = true
export const layout = false

export const Route = {
    name: 'Audit',
    params: z.object({}),
    // Search scaffolded from lib/url-state schemas — hand-maintain here.
    search: z.looseObject({
        q: z.string().optional(),
        action: z.string().optional(),
        actor: z.string().optional(),
        resource: z.string().optional(),
        project: z.string().optional(),
        service: z.string().optional(),
        from: z.string().optional(),
        to: z.string().optional(),
        correlation: z.string().optional(),
        request: z.string().optional(),
        trace: z.string().optional(),
    }),
}
