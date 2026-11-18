import { z } from 'zod'

// Auto-generated flags - DO NOT EDIT manually, these are synced by dr:build
export const page = true;
export const layout = true;
export const Route = {
    name: 'AuthDashboardDockerImages',
    params: z.object({}),
    search: z.object({
        q: z.string().default(''),
        view: z.enum(['all', 'dangling']).default('all'),
        sort: z.string().default(''),
        page: z.number().int().min(1).default(1),
    }),
}
