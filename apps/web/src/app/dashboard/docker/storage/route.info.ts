import { z } from 'zod'

// Auto-generated flags - DO NOT EDIT manually, these are synced by dr:build
export const page = true
export const layout = false
export const Route = {
    name: 'AuthDashboardDockerStorage',
    params: z.object({}),
    search: z.object({
        kind: z.enum(['networks', 'volumes']).default('networks'),
    }),
}
