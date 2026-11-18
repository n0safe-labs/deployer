import { z } from 'zod'

// Auto-generated flags - DO NOT EDIT manually, these are synced by dr:build
export const page = true;
export const layout = false;
export const Route = {
    name: 'AuthDashboardOperationsAudit',
    params: z.object({}),
    // The ledger's toolbar and open History target: every one survives reload and
    // Back, and a typed Link can produce a filtered triage view (wave-4 03 D1).
    search: z.object({
        q: z.string().optional(),
        action: z.string().optional(),
        actorId: z.string().optional(),
        targetId: z.string().optional(),
        from: z.string().optional(),
        to: z.string().optional(),
        history: z.string().optional(),
        /** A saved-view slug (`_utils/audit-query.ts`). */
        view: z.string().optional(),
    }),
}
