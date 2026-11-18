import { z } from 'zod'

import { nodesQuerySchema } from './_utils/nodes-query'

// Auto-generated flags - DO NOT EDIT manually, these are synced by dr:build
export const page = true;
export const layout = false;
export const Route = {
    name: 'AuthDashboardNodes',
    params: z.object({}),
    // Tab is a navigation; presence/plane/join are the two tabs' own facets and
    // every one survives reload and Back (wave-4 04 §3, wave-3 37 §2).
    search: nodesQuerySchema,
}
