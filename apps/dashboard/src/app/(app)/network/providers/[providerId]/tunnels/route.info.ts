import { z } from 'zod'

// Auto-generated flags — DO NOT EDIT
export const page = true;
export const layout = false;

export const Route = {
    name: 'NetworkProvidersProviderIdTunnels',
    params: z.object({
        providerId: z.string(),
    }),
    search: z.looseObject({}),
}
