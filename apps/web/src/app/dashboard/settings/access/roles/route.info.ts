import { z } from 'zod'

export const page = true;
export const layout = false;
export const Route = {
    name: 'AuthDashboardSettingsAccessRoles',
    params: z.object({}),
    // The capability matrix's name filter (wave-4/22 row 21 lists Roles as
    // unfiltered; the field exists, so its value is declared and shareable).
    search: z.object({
        q: z.string().optional(),
    }),
}
