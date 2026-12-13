import { z } from 'zod'

// Auto-generated flags — DO NOT EDIT
export const page = true;
export const layout = true;

export const Route = {
    name: 'OrgInviteToken',
    params: z.object({
        token: z.string(),
    }),
    search: z.looseObject({}),
}
