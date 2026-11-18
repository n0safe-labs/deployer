import { z } from 'zod'

export const page = true;
export const layout = false;
export const Route = {
    name: 'AuthDashboardSettingsAccess',
    params: z.object({}),
    search: z.object({
        view: z.enum(['people', 'review', 'invitations']).optional(),
        q: z.string().optional(),
        role: z.string().optional(),
        status: z.string().optional(),
        sort: z.string().optional(),
        page: z.string().optional(),
    }),
}
