import { z } from 'zod'

import { environmentsQuerySchema } from './_models/environments-query'

// Auto-generated flags - DO NOT EDIT manually, these are synced by dr:build
export const page = true;
export const layout = false;
export const Route = {
    name: 'AuthDashboardProjectsProjectIdEnvironments',
    params: z.object({
        projectId: z.string(),
    }),
    // `env`/`vs` are the comparison pair and `view=coverage` the matrix on the
    // same route; the schema owns them for the view and the boundary alike.
    search: environmentsQuerySchema,
}
