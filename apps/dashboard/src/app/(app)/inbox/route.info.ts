import { z } from 'zod'

// Auto-generated flags — DO NOT EDIT
export const page = true
export const layout = false

export const Route = {
    name: 'Inbox',
    params: z.object({}),
    // Search scaffolded from lib/url-state schemas — hand-maintain here.
    search: z.looseObject({
        q: z.string().optional(),
        state: z.enum(['open', 'snoozed', 'dismissed']).optional(),
        kind: z
            .enum([
                'all',
                'approval',
                'admission',
                'deployment',
                'node',
                'edge',
                'mesh',
                'incident',
                'access_review',
                'delivery_failure',
                'service',
            ])
            .optional(),
        source: z
            .enum([
                'all',
                'approvals',
                'admissions',
                'deployments',
                'nodes',
                'ingress',
                'incidents',
                'access_reviews',
                'deliveries',
                'events',
            ])
            .optional(),
        severity: z.enum(['all', 'blocking', 'action']).optional(),
        approval: z.string().optional(),
        offset: z.number().int().optional(),
        limit: z.number().int().optional(),
    }),
}
