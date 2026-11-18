import { z } from 'zod'

// Auto-generated flags - DO NOT EDIT manually, these are synced by dr:build
export const page = true;
export const layout = true;
export const Route = {
    name: 'AuthDashboardDockerContainers',
    params: z.object({}),
    // The saved-view slug; the rest of the container filters are read by
    // `_models/container-list.model.ts` (`CONTAINER_LIST_QUERY_SCHEMA`).
    search: z.object({
        view: z.string().optional(),
    }),
}
