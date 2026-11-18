import { z } from 'zod'

// Auto-generated flags - DO NOT EDIT manually, these are synced by dr:build
export const page = true;
export const layout = false;
export const Route = {
    name: 'AuthDashboardProjectsProjectIdServicesServiceIdConfigurationEnvironment',
    params: z.object({
        projectId: z.string(),
        serviceId: z.string(),
    }),
    // Environment scope inherited from the service tab strip, and the variable
    // editor's key search (wave-4/22 row 13). Both are URL state, so a reload
    // and a pasted link keep the editor exactly as it was.
    search: z.object({
        env: z.string().optional(),
        q: z.string().optional(),
    }),
}
