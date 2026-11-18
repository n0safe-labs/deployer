import { z } from 'zod'

// Auto-generated flags - DO NOT EDIT manually, these are synced by dr:build
export const page = true;
export const layout = false;
export const Route = {
    name: 'AuthDashboardDockerImagesImageId',
    params: z.object({
        imageId: z.string().min(1),
    }),
    search: z.object({
        tab: z.enum(['overview', 'layers', 'security', 'labels']).default(
            'overview'
        ),
    }),
}
