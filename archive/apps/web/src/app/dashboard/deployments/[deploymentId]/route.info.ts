import { z } from 'zod'

// Auto-generated flags - DO NOT EDIT manually, these are synced by dr:build
export const page = true;
export const layout = true;
export const Route = {
    name: 'AuthDashboardDeploymentsDeploymentId',
    params: z.object({
        deploymentId: z.string(),
    }),
    // The ledger filters this run was opened from. They are not read as filters
    // here;  they are carried back to the list by "Back to runs", so returning
    // restores the exact scope, search and sort instead of the whole mesh.
    search: z.object({
        project: z.string().optional(),
        service: z.string().optional(),
        environment: z.string().optional(),
        env: z.string().optional(),
        status: z.string().optional(),
        q: z.string().optional(),
        sort: z.string().optional(),
        // The pane pair (`lib/query/panes.ts`): `<kind>:<id>` beside this run,
        // and the success this run is compared with. Both survive reload.
        pane: z.string().optional(),
        compare: z.string().optional(),
    }),
}
