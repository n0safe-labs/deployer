import { z } from 'zod'

// Auto-generated flags - DO NOT EDIT manually, these are synced by dr:build
export const page = true
export const layout = false
export const Route = {
    name: 'AuthDashboardProjectsProjectIdSettings',
    params: z.object({
        projectId: z.string(),
    }),
    search: z.object({
        section: z.enum(['general', 'domains', 'access', 'danger']).optional(),
    }),
}
