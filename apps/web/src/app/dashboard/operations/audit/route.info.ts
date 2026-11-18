import { z } from 'zod'

import { auditListQuerySchema } from './_utils/audit-list-query'

// Auto-generated flags - DO NOT EDIT manually, these are synced by dr:build
export const page = true;
export const layout = false;
export const Route = {
    name: 'AuthDashboardOperationsAudit',
    params: z.object({}),
    // The ledger's toolbar and open History target: every one survives reload and
    // Back, and a typed Link can produce a filtered triage view (wave-4 03 D1).
    search: auditListQuerySchema,
}
