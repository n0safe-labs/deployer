import { z } from 'zod'

// Auto-generated flags — DO NOT EDIT
export const page = true
export const layout = false

export const Route = {
    name: 'GroupsPath',
    params: z.object({
        path: z.string().array(),
    }),
    // Search scaffolded from lib/url-state schemas — hand-maintain here.
    search: z.looseObject({
        tab: z
            .enum([
                'contents',
                'graph',
                'settings',
                'environments',
                'network',
                'previews',
                'access',
                'manage',
            ])
            .optional(),
        section: z.string().optional(),
        env: z.string().optional(),
        view: z.string().optional(),
        net: z
            .enum([
                'overview',
                'reach',
                'policies',
                'routes',
                'ports',
                'bindings',
            ])
            .optional(),
        q: z.string().optional(),
        state: z
            .enum(['all', 'ready', 'setting-up', 'failed', 'expired'])
            .optional(),
    }),
}
