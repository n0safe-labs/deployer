import { z } from 'zod'

// Auto-generated flags — DO NOT EDIT
export const page = true;
export const layout = true;

export const Route = {
    name: 'NetworkProvidersProviderId',
    params: z.object({
        providerId: z.string(),
    }),
    search: z.looseObject({}),
}
