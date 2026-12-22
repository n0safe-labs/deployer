import { z } from 'zod'

// Auto-generated flags — DO NOT EDIT
export const page = true
export const layout = false

export const Route = {
    name: 'StacksStackId',
    params: z.object({
        stackId: z.string(),
    }),
    search: z.looseObject({}),
}
