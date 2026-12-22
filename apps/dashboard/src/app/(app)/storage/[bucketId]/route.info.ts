import { z } from 'zod'

// Auto-generated flags — DO NOT EDIT
export const page = true
export const layout = false

export const Route = {
    name: 'StorageBucketId',
    params: z.object({
        bucketId: z.string(),
    }),
    // Search scaffolded from lib/url-state schemas — hand-maintain here.
    search: z.looseObject({
        tab: z
            .enum([
                'overview',
                'policy',
                'credentials',
                'lifecycle',
                'usage',
                'access',
                'objects',
                'sweeps',
            ])
            .optional(),
    }),
}
