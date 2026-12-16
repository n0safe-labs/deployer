import { z } from 'zod'

// Auto-generated flags — DO NOT EDIT
export const page = true
export const layout = true

export const Route = {
    name: 'ResetPassword',
    params: z.object({}),
    search: z.looseObject({
        token: z.union([z.string(), z.string().array()]).optional(),
    }),
}
