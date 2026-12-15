import { z } from 'zod'

// Auto-generated flags — DO NOT EDIT
export const page = true
export const layout = false

export const Route = {
    name: 'AccessAudit',
    params: z.object({}),
    // Search scaffolded from lib/url-state schemas — hand-maintain here.
    search: z.looseObject({
        action: z.string().optional(),
        actorId: z.string().optional(),
        targetId: z.string().optional(),
        group: z
            .enum(['all', 'sign-in', 'created', 'changed', 'removed', 'other'])
            .optional(),
        resource: z
            .enum([
                'all',
                'people',
                'roles',
                'invitations',
                'keys',
                'sessions',
                'other',
            ])
            .optional(),
        outcome: z.enum(['all', 'success', 'refused']).optional(),
        range: z.enum(['any', 'today', '7d', '30d', 'custom']).optional(),
        from: z.string().optional(),
        to: z.string().optional(),
    }),
}
