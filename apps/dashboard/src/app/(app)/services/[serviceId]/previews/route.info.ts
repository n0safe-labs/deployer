import { z } from 'zod'

// Auto-generated flags — DO NOT EDIT
export const page = true;
export const layout = false;

export const Route = {
    name: 'ServicesServiceIdPreviews',
    params: z.object({
        serviceId: z.string(),
    }),
    search: z.looseObject({}),
}
