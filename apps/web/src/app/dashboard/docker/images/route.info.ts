import { z } from 'zod'

import { imageListQuerySchema } from './models'

// Auto-generated flags - DO NOT EDIT manually, these are synced by dr:build
export const page = true;
export const layout = true;
export const Route = {
    name: 'AuthDashboardDockerImages',
    params: z.object({}),
    search: imageListQuerySchema,
}
