import { z } from 'zod'

// Auto-generated flags — DO NOT EDIT
export const page = true
export const layout = false

export const Route = {
    name: 'SettingsUsageBillingInvoices',
    params: z.object({}),
    // Search scaffolded from lib/url-state schemas — hand-maintain here.
    search: z.looseObject({
        status: z
            .enum([
                'all',
                'draft',
                'open',
                'past_due',
                'paid',
                'void',
                'uncollectible',
            ])
            .optional(),
        offset: z.number().int().optional(),
        limit: z.number().int().optional(),
    }),
}
