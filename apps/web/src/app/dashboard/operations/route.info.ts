import { z } from 'zod'

// Auto-generated flags - DO NOT EDIT manually, these are synced by dr:build
export const page = true;
export const layout = false;
export const Route = {
    name: 'AuthDashboardOperations',
    params: z.object({}),
    // The typed-link contract (AUDIT §4.1): every key the view reads is declared
    // here, so `AuthDashboardOperations.Link` builds `?state=snoozed&owner=mine`
    // and no filter is a hand-written URL (wave-4/03 D7, acceptance 1).
    //
    // Literals on purpose: `dr:build` rewrites this file and cannot read a tuple
    // imported from another module. `_models/inbox-view.ts` parses the same
    // values and a test asserts the two schemas agree.
    search: z.object({
        state: z.enum(['open', 'snoozed', 'dismissed']).default('open'),
        // `?type=approval` is what the deleted settings route redirects to.
        type: z
            .enum([
                'all',
                'approval',
                'admission',
                'deployment',
                'node',
                'edge',
                'mesh',
            ])
            .default('all'),
        owner: z.enum(['all', 'mine']).default('all'),
        sort: z.enum(['severity', 'age']).default('severity'),
        approval: z.string().default(''),
        admission: z.string().default(''),
    }),
}
