import { z } from 'zod'

// Auto-generated flags — DO NOT EDIT
export const page = true;
export const layout = false;

export const Route = {
    name: 'FleetNetworks',
    params: z.object({}),
    // Search scaffolded from lib/url-state schemas — hand-maintain here.
    search: z.looseObject({
        q: z.string().optional(),
        driver: z.enum(['all', 'overlay', 'bridge', 'host']).optional(),
        sort: z.string().optional(),
        network: z.string().optional(),
    }),
}
