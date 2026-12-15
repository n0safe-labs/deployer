import { z } from 'zod'

// Auto-generated flags — DO NOT EDIT
export const page = true
export const layout = false

export const Route = {
    name: 'RunbookRunDetail',
    params: z.object({
        id: z.string(),
        runId: z.string(),
    }),
    search: z.looseObject({}),
}
