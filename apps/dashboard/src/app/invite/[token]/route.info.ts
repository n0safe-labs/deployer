import { z } from 'zod'

// Auto-generated flags — DO NOT EDIT
export const page = true;
export const layout = true;

export const Route = {
    name: 'InviteToken',
    params: z.object({
        token: z.string(),
    }),
    search: z.looseObject({}),
}
