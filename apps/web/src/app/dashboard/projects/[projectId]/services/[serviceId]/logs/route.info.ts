import { z } from 'zod'

// Auto-generated flags - DO NOT EDIT manually, these are synced by dr:build
export const page = true;
export const layout = false;
export const Route = {
    name: 'AuthDashboardProjectsProjectIdServicesServiceIdLogs',
    params: z.object({
        projectId: z.string(),
        serviceId: z.string(),
    }),
    // Every key the panes read is declared here, so a typed `Link` can build a
    // filtered log view and no filter is a hand-written URL
    // (wave-4/22 F16, acceptance 1). `_models/service-logs-query.ts` parses the
    // same values.
    search: z.object({
        tab: z.enum(['output', 'events']).optional(),
        q: z.string().optional(),
        source: z
            .enum(['container', 'deployment', 'replica', 'mesh'])
            .optional(),
        container: z.string().optional(),
        replicaId: z.string().optional(),
        replica: z.string().optional(),
        replicas: z.string().optional(),
    }),
}
