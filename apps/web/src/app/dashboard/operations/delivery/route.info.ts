import { z } from 'zod'

// Auto-generated flags - DO NOT EDIT manually, these are synced by dr:build
export const page = true;
export const layout = false;
export const Route = {
    name: 'AuthDashboardOperationsDelivery',
    params: z.object({}),
    // Both dialogs are URL-keyed: `?channel=<id|new>` edits or creates, and
    // `?remove=<id>` confirms a delete. Back closes them (AUDIT §4.4).
    search: z.object({
        channel: z.string().default(''),
        remove: z.string().default(''),
    }),
}
