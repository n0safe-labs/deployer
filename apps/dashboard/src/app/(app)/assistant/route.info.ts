import { z } from 'zod'

// Auto-generated flags — DO NOT EDIT
export const page = true
export const layout = false

export const Route = {
    name: 'Assistant',
    params: z.object({}),
    // Search scaffolded from lib/url-state schemas — hand-maintain here.
    search: z.looseObject({
        kind: z
            .enum(['incident_summary', 'failure_explanation', 'runbook_step'])
            .optional(),
        incident: z.string().optional(),
        release: z.string().optional(),
        question: z.string().optional(),
    }),
}
