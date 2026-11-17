import { z } from 'zod'

// Auto-generated flags - DO NOT EDIT manually, these are synced by dr:build
export const page = true
export const layout = false
export const Route = {
    name: 'AuthDashboardNodes',
    params: z.object({}),
    search: z.object({
        tab: z.enum(['fleet', 'membership', 'capacity']).optional(),
    }),
}
