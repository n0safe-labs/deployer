import { z } from 'zod'

import { listQuerySchema } from '@/lib/query/grammar'

// Auto-generated flags - DO NOT EDIT manually, these are synced by dr:build
export const page = true;
export const layout = true;
export const Route = {
    name: 'AuthDashboardProjects',
    params: z.object({}),
    // `q`, `sort` and `page` live in the URL; the view's `useListQuery` reads the
    // same grammar, so the boundary keeps every key the view writes.
    search: listQuerySchema,
}
