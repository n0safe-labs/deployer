import { z } from 'zod'

import { CONTAINER_LIST_QUERY_SCHEMA } from './_models/container-list.model'

// Auto-generated flags - DO NOT EDIT manually, these are synced by dr:build
export const page = true;
export const layout = true;
export const Route = {
    name: 'AuthDashboardDockerContainers',
    params: z.object({}),
    // The saved-view slug and the container filters: one schema, owned by
    // `_models/container-list.model.ts`.
    search: CONTAINER_LIST_QUERY_SCHEMA,
}
