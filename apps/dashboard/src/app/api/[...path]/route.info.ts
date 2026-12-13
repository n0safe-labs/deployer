import { z } from 'zod'

// Auto-generated flags — DO NOT EDIT
export const page = false;
export const layout = false;

export const Route = {
    name: 'ApiPath',
    params: z.object({
        path: z.string().array(),
    }),
    search: z.looseObject({}),
}
