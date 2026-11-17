import { z } from 'zod'

// Auto-generated flags - DO NOT EDIT manually, these are synced by dr:build
export const page = true
export const layout = false
export const Route = {
    name: 'AuthDashboardDeployments',
    params: z.object({}),
    search: z.object({
        project: z.string().optional(),
        service: z.string().optional(),
        deploymentId: z.string().optional(),
        status: z.string().optional(),
        environment: z.string().optional(),
    }),
}
