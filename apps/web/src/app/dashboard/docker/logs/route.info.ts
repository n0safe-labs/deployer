import { z } from 'zod'

// Auto-generated flags - DO NOT EDIT manually, these are synced by dr:build
export const page = true;
export const layout = true;
export const Route = {
    name: 'AuthDashboardDockerLogs',
    params: z.object({}),
    // The console owns its URL keys (`components/console/log-search.ts`): the
    // target and stream window, then the search/view flags. Declared so a typed
    // link can open the exact container and filter, and so no key is read
    // without a declaration (wave-4/22 acceptance 1, F18).
    search: z.object({
        container: z.string().optional(),
        since: z.string().optional(),
        until: z.string().optional(),
        q: z.string().optional(),
        levels: z.string().optional(),
        only: z.string().optional(),
        follow: z.string().optional(),
        wrap: z.string().optional(),
        time: z.string().optional(),
        /** The second console (`lib/query/panes.ts`), never the primary target. */
        pane: z.string().optional(),
    }),
}
