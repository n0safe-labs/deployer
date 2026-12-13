import { z } from 'zod'

// Auto-generated flags — DO NOT EDIT
export const page = true;
export const layout = false;

export const Route = {
    name: 'ServicesServiceIdSettings',
    params: z.object({
        serviceId: z.string(),
    }),
    search: z.looseObject({}),
}
