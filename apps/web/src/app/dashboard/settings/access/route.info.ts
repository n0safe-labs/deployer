import { z } from 'zod'

import { accessQuerySchema } from './_utils/access-query'

// Auto-generated flags - DO NOT EDIT manually, these are synced by dr:build
export const page = true;
export const layout = false;
export const Route = {
    name: 'AuthDashboardSettingsAccess',
    params: z.object({}),
    // `view` is the lens (narrowed by `accessView`), `role` the stored slug.
    search: accessQuerySchema,
}
