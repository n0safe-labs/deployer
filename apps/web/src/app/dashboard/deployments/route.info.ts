import { z } from 'zod'

import { ledgerRouteSearchSchema } from './_utils/ledger'

// Auto-generated flags - DO NOT EDIT manually, these are synced by dr:build
export const page = true;
export const layout = true;
export const Route = {
    name: 'AuthDashboardDeployments',
    params: z.object({}),
    // The read grammar (`lib/query/grammar.ts`) plus the ledger's facets:
    // the URL is the store.
    search: ledgerRouteSearchSchema,
}
