import { z } from 'zod'

// Auto-generated flags - DO NOT EDIT manually, these are synced by dr:build
export const page = true;
export const layout = false;
export const Route = {
    name: 'AuthDashboardProjectsProjectIdEnvironments',
    params: z.object({
        projectId: z.string(),
    }),
    search: z.object({
        /** Left side of a comparison. */
        env: z.string().optional(),
        /** Right side of a comparison;
         *         * the pair is in the URL so a link reproduces it. */
        vs: z.string().optional(),
        /** `coverage` — the service × environment matrix on the same route. */
        view: z.string().optional(),
    }),
}
