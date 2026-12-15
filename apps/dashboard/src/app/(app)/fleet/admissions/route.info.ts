import { z } from 'zod'

// Auto-generated flags — DO NOT EDIT
export const page = true
export const layout = false

export const Route = {
    name: 'FleetAdmissions',
    params: z.object({}),
    // Search scaffolded from lib/url-state schemas — hand-maintain here.
    search: z.looseObject({
        status: z
            .enum(['pending', 'approved', 'rejected', 'cancelled', 'all'])
            .optional(),
    }),
}
