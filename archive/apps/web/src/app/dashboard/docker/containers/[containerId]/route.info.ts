import { z } from 'zod'

import { containerDetailSearchSchema } from '../_models/container-tab'

// Auto-generated flags - DO NOT EDIT manually, these are synced by dr:build
export const page = true;
export const layout = false;
export const Route = {
    name: 'AuthDashboardDockerContainersContainerId',
    params: z.object({
        containerId: z.string().min(1),
    }),
    search: containerDetailSearchSchema,
}
