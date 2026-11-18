import { z } from 'zod'

import { ACTIVITY_QUERY_SCHEMA } from './_utils/activity-query'

// Auto-generated flags - DO NOT EDIT manually, these are synced by dr:build
export const page = true;
export const layout = true;
export const Route = {
    name: 'AuthDashboardDockerActivity',
    params: z.object({}),
    search: ACTIVITY_QUERY_SCHEMA,
}
