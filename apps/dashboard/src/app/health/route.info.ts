import { z } from 'zod'

// Auto-generated flags — DO NOT EDIT
export const page = false;
export const layout = false;

export const Route = {
    name: 'Health',
    params: z.object({}),
    search: z.looseObject({}),
}

export const GET = {
    result: z.object({
        ok: z.literal(true),
        api: z.enum(['up', 'down', 'unknown']),
        checkedAt: z.string(),
    }),
}
