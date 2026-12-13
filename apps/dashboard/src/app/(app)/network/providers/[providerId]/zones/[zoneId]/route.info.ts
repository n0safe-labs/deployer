import { z } from 'zod'

// Auto-generated flags — DO NOT EDIT
export const page = true;
export const layout = false;

export const Route = {
    name: 'NetworkProvidersProviderIdZonesZoneId',
    params: z.object({
        providerId: z.string(),
        zoneId: z.string(),
    }),
    // Search scaffolded from lib/url-state schemas — hand-maintain here.
    search: z.looseObject({
        type: z.enum(['any', 'A', 'AAAA', 'CNAME', 'TXT']).optional(),
        q: z.string().optional(),
        lane: z.boolean().optional(),
        page: z.number().int().optional(),
    }),
}
