import { z } from 'zod'

// Auto-generated flags — DO NOT EDIT
export const page = true;
export const layout = false;

export const Route = {
    name: 'Infrastructure',
    params: z.object({}),
    // Search scaffolded from lib/url-state schemas — hand-maintain here.
    search: z.looseObject({
        view: z.enum(['map', 'list']).optional(),
        panel: z.enum(['node', 'findings', 'events']).optional(),
        q: z.string().optional(),
        sel: z.string().optional(),
        focus: z.string().optional(),
        previews: z.boolean().optional(),
        platform: z.boolean().optional(),
        external: z.boolean().optional(),
        crossings: z.boolean().optional(),
        hideEnv: z.string().array().optional(),
    }),
}
