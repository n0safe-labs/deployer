import { z } from 'zod'

// Auto-generated flags - DO NOT EDIT manually, these are synced by dr:build
export const page = true;
export const layout = false;
export const Route = {
    name: 'AuthDashboardProjectsProjectIdServicesServiceIdConfiguration',
    params: z.object({
        projectId: z.string(),
        serviceId: z.string(),
    }),
    search: z.object({
        // Environment scope, carried by the service tab strip so switching to
        // Configuration does not silently widen it back to all environments.
        // Declared here so the typed `Link` keeps the value; the build section
        // itself is service-wide and reads no per-environment data.
        env: z.string().optional(),
    }),
}
