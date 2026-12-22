import { z } from 'zod'

// Auto-generated flags — DO NOT EDIT
export const page = true
export const layout = false

export const Route = {
    name: 'AccessReviewer',
    params: z.object({}),
    search: z.looseObject({ review: z.string().optional() }),
}
