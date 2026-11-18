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
        // Security tab filters (wave-4/22 rows 20–21): each is read by a pane,
        // so each is declared here and survives reload/Back.
        q: z.string().optional(),
        sort: z.string().optional(),
        severity: z.string().optional(),
        scanner: z.string().optional(),
        tool: z.string().optional(),
        stage: z.string().optional(),
        type: z.string().optional(),
    }),
}
