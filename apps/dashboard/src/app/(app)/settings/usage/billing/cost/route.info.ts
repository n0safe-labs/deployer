import { z } from 'zod'

// Auto-generated flags — DO NOT EDIT
export const page = true;
export const layout = false;

export const Route = {
    name: 'SettingsUsageBillingCost',
    params: z.object({}),
    // Search scaffolded from lib/url-state schemas — hand-maintain here.
    search: z.looseObject({
        range: z.enum(['7d', '30d', '90d']).optional(),
        groupBy: z.enum(['project', 'cost_centre', 'environment']).optional(),
    }),
}
