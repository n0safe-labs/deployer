import { z } from 'zod'

// Auto-generated flags — DO NOT EDIT
export const page = true;
export const layout = true;

export const Route = {
    name: 'Signin',
    params: z.object({}),
    // Search scaffolded from lib/url-state schemas — hand-maintain here.
    search: z.looseObject({
        next: z.union([z.string(), z.string().array()]).optional(),
    }),
}
