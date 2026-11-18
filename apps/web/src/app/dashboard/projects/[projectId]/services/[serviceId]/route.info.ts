import { z } from 'zod'

// Auto-generated flags - DO NOT EDIT manually, these are synced by dr:build
export const page = true;
export const layout = true;
export const Route = {
    name: 'AuthDashboardProjectsProjectIdServicesServiceId',
    params: z.object({
        projectId: z.string(),
        serviceId: z.string(),
    }),
    search: z.object({
        // Environment scope, read by `useServiceEnv` (Overview) and carried by
        // the tab strip. Declared so the typed Link keeps it instead of
        // stripping it back to all environments.
        env: z.string().optional(),
    }),
}
