import { z } from 'zod'

// Auto-generated flags - DO NOT EDIT manually, these are synced by dr:build
export const page = true;
export const layout = true;
export const Route = {
    name: 'AuthDashboardServices',
    params: z.object({}),
    search: z.object({
        /** The one scope: `/projects/[id]/services` 308s here with this set. */
        project: z.string().optional(),
        /** Server-side name search (`filter.name.ilike`). */
        q: z.string().optional(),
        /** `name` | `name.desc` | `updated.desc` — the orders `service.list` can honour. */
        sort: z.string().optional(),
        /** 1-based offset page over `meta.total`;
         *         * the view parses it as a number. */
        page: z.string().optional(),
    }),
}
