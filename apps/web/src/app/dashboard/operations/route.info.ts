import { z } from 'zod'

// Auto-generated flags - DO NOT EDIT manually, these are synced by dr:build
export const page = true
export const layout = false
export const Route = {
    name: 'AuthDashboardOperations',
    params: z.object({}),
    search: z.object({
        // `?type=approval` is what the deleted settings route redirects to. It is
        // accepted and renders the approvals inbox — the only inbox source today.
        type: z.string().optional(),
    }),
}
