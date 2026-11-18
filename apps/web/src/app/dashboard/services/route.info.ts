import { z } from 'zod'

// Auto-generated flags - DO NOT EDIT manually, these are synced by dr:build
export const page = true
export const layout = false
export const Route = {
    name: 'AuthDashboardServices',
    params: z.object({}),
    search: z.object({
        /** Scope the index to one project: `/projects/[id]/services` and the project tab. */
        project: z.string().optional(),
    }),
}
