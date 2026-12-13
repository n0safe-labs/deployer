import { z } from 'zod'

// Auto-generated flags — DO NOT EDIT
export const page = true;
export const layout = false;

export const Route = {
    name: 'ReleasesSetsReleaseSetId',
    params: z.object({
        releaseSetId: z.string(),
    }),
    search: z.looseObject({}),
}
