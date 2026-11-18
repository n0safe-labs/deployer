import { z } from 'zod'

// Auto-generated flags - DO NOT EDIT manually, these are synced by dr:build
export const page = true;
export const layout = true;
export const Route = {
    name: 'AuthDashboardDeployments',
    params: z.object({}),
    search: z.object({
        // The read grammar (`lib/query/grammar.ts`): the URL is the store.
        q: z.string().optional(),
        status: z.string().optional(),
        /** Environment, one slug — never the second spelling, `environment`. */
        env: z.string().optional(),
        project: z.string().optional(),
        service: z.string().optional(),
        node: z.string().optional(),
        /** `<key>` or `<key>.desc`, a field the list contract sorts. */
        sort: z.string().optional(),
        page: z.number().int().min(1).optional(),
        /**
         * A saved-view slug (`wave-4/22 §3.4`), resolved by `_utils/ledger.ts`
         * against the ledger schema. The slug stays in the URL; the params it
         * names are never written back over the operator's link.
         */
        view: z.string().optional(),
        /**
         * @deprecated Legacy aliases still emitted by the service and deploy
         * flows. The ledger reads `env` and the run route (`[deploymentId]`)
         * reads the id;
         *         * both callers must move in their own wave-2 change.
         */
        environment: z.string().optional(),
        deploymentId: z.string().optional(),
    }),
}
