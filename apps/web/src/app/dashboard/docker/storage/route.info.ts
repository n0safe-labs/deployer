import { z } from 'zod'

// Auto-generated flags - DO NOT EDIT manually, these are synced by dr:build
export const page = true;
export const layout = true;
export const Route = {
    name: 'AuthDashboardDockerStorage',
    params: z.object({}),
    search: z.object({
        /** Which list the route shows. Switches push a history entry. */
        kind: z.enum(['networks', 'volumes']).catch('networks'),
        /** Free text over the loaded inventory (name, mountpoint/subnet, driver). */
        q: z.string().catch(''),
        /** One usage vocabulary for both kinds. */
        view: z.enum(['all', 'in-use', 'unused']).catch('all'),
        /** `<column>` or `<column>.desc`;
         *         * resolved per kind. */
        sort: z.string().catch(''),
        /** The volume sheet, keyed by the object so Back closes it. */
        volume: z.string().catch(''),
        /** The network sheet, same contract. */
        network: z.string().catch(''),
    }),
}
