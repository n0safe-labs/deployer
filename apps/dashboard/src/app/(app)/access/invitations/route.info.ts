import { z } from 'zod'

// Auto-generated flags — DO NOT EDIT
export const page = true
export const layout = false

export const Route = {
    name: 'AccessInvitations',
    params: z.object({}),
    // Search scaffolded from lib/url-state schemas — hand-maintain here.
    search: z.looseObject({
        q: z.string().optional(),
        status: z
            .enum(['all', 'pending', 'used', 'expired', 'revoked'])
            .optional(),
        sort: z.string().optional(),
    }),
}
