import { z } from 'zod'

// Auto-generated flags — DO NOT EDIT
export const page = true
export const layout = false

export const Route = {
    name: 'ProjectsProjectId',
    params: z.object({
        projectId: z.string(),
    }),
    // Search scaffolded from the activity feed's list-grammar extension
    // (domains/activity/components/activity-feed.tsx) — hand-maintain here.
    search: z.looseObject({
        kind: z.string().optional(),
        actor: z.string().optional(),
        from: z.string().optional(),
        to: z.string().optional(),
        page: z.string().optional(),
    }),
}
