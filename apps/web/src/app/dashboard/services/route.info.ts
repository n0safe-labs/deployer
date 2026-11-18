import { z } from 'zod'

import { servicesListQuerySchema } from './_models/services-list'

// Auto-generated flags - DO NOT EDIT manually, these are synced by dr:build
export const page = true;
export const layout = true;
export const Route = {
    name: 'AuthDashboardServices',
    params: z.object({}),
    /**
     * `project` (the one scope: `/projects/[id]/services` 308s here with it set),
     * `q`, `sort` and `page` — the keys `service.list` can honour.
     */
    search: servicesListQuerySchema,
}
