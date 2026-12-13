import { z } from 'zod'

// Auto-generated flags — DO NOT EDIT
export const page = true;
export const layout = false;

export const Route = {
    name: 'ServicesServiceIdHealth',
    params: z.object({
        serviceId: z.string(),
    }),
    search: z.looseObject({}),
}
