import { z } from 'zod'

// Auto-generated flags — DO NOT EDIT
export const page = true;
export const layout = true;

export const Route = {
    name: 'StatusSlug',
    params: z.object({
        slug: z.string(),
    }),
    search: z.looseObject({}),
}
